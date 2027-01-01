#![cfg(unix)]

use std::fs;
use std::os::unix::fs::symlink;
use std::sync::Arc;

use workspace_hub_lib::platform::macos::ScanStatus;
use workspace_hub_lib::services::ScanFolderChange::{Add, Remove};
use workspace_hub_lib::{AppService, MacOsPlatformAdapter, MockPlatformAdapter};

#[test]
fn folder_changes_survive_restart_and_drive_reconnection() {
    let temp = tempfile::tempdir().unwrap();
    let drive = temp.path().join("External");
    let sub = drive.join("科学工具");
    let other = temp.path().join("Other");
    fs::create_dir_all(sub.join("Plot.app/Contents/Helper.app")).unwrap();
    fs::create_dir_all(other.join("Notes.APP")).unwrap();
    let open = || AppService::open(temp.path(), Arc::new(MockPlatformAdapter::new())).unwrap();
    let service = open();
    let paths = [&drive, &sub, &other, &drive].map(|p| p.to_str().unwrap().to_owned());
    let folders = service.update_app_scan_folders(Add(paths.into())).unwrap();
    assert_eq!(folders.len(), 3);
    assert!(folders.iter().all(|f| f.status == ScanStatus::Complete));
    let apps = service.search_installed_apps("科学工具", None).unwrap();
    assert_eq!(apps.len(), 1);
    let workspace = service.create_workspace("Lab", None, None, None).unwrap();
    let app = service
        .launch_workspace_app(&workspace.id, &apps[0].id)
        .unwrap();
    drop(service);

    let service = open();
    assert_eq!(service.list_app_scan_folders().unwrap(), folders);
    let offline = temp.path().join("unmounted");
    fs::rename(&drive, &offline).unwrap();
    let remaining = service.refresh_installed_apps().unwrap();
    assert!(remaining.iter().any(|item| item.name == "Notes"));
    assert!(!remaining.iter().any(|item| item.id == apps[0].id));
    assert_eq!(
        service.list_app_scan_folders().unwrap()[0].status,
        ScanStatus::Unavailable
    );
    service
        .update_app_scan_folders(Remove(folders[1].path.clone()))
        .unwrap();
    fs::rename(offline, drive).unwrap();
    service.refresh_installed_apps().unwrap();
    let found = service
        .search_installed_apps("Plot", Some(&workspace.id))
        .unwrap();
    assert_eq!(found[0].id, apps[0].id);
    assert!(found[0].already_in_workspace);

    service
        .update_app_scan_folders(Remove(folders[0].path.clone()))
        .unwrap();
    assert!(service
        .search_installed_apps("Plot", None)
        .unwrap()
        .is_empty());
    assert_eq!(
        service
            .launch_workspace_app(&workspace.id, &apps[0].id)
            .unwrap()
            .id,
        app.id
    );
}

#[test]
fn manual_and_scanned_entries_share_one_catalog_item() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap().join("Tools");
    let bundle = root.join("WorkspaceFolderFixture.app");
    fs::create_dir_all(&bundle).unwrap();
    let service = AppService::open(temp.path(), Arc::new(MacOsPlatformAdapter::new())).unwrap();
    let path = root.to_str().unwrap().to_owned();
    service
        .update_app_scan_folders(Add(vec![path.clone()]))
        .unwrap();
    let scanned = service
        .search_installed_apps("WorkspaceFolderFixture", None)
        .unwrap();
    service
        .update_app_scan_folders(Remove(path.clone()))
        .unwrap();
    let manual = service
        .add_manual_app(bundle.to_str().unwrap(), None)
        .unwrap();
    assert_eq!(manual.id, scanned[0].id);
    assert_eq!(manual.source, "manualPath");
    service.update_app_scan_folders(Add(vec![path])).unwrap();
    assert_eq!(
        service
            .search_installed_apps("WorkspaceFolderFixture", None)
            .unwrap(),
        vec![manual]
    );
}

#[test]
fn scan_stays_inside_the_selected_directory_and_limits_recursion() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("Tools");
    let nested = root.join("Example.app/Contents");
    fs::create_dir_all(&nested).unwrap();
    fs::create_dir_all(root.join("1/2/3/4/5/6/7/TooDeep.app")).unwrap();
    fs::create_dir_all(root.join(".Hidden/Hidden.app")).unwrap();
    fs::create_dir_all(temp.path().join("Outside.app")).unwrap();
    symlink(&root, root.join("Loop")).unwrap();
    symlink(temp.path().join("Outside.app"), root.join("Alias.app")).unwrap();
    let service = AppService::open(temp.path(), Arc::new(MockPlatformAdapter::new())).unwrap();
    let path = root.to_str().unwrap().to_owned();
    for invalid in ["/", "relative", nested.to_str().unwrap()] {
        assert!(service
            .update_app_scan_folders(Add(vec![path.clone(), invalid.into()]))
            .is_err());
        assert!(service.list_app_scan_folders().unwrap().is_empty());
    }
    let folders = service.update_app_scan_folders(Add(vec![path])).unwrap();
    assert_eq!(folders[0].status, ScanStatus::Partial);
    let apps = service.search_installed_apps("Tools/", None).unwrap();
    let names: Vec<_> = apps
        .iter()
        .filter(|app| app.platform == "macos")
        .map(|app| app.name.as_str())
        .collect();
    assert_eq!(names, ["Example"]);
    fs::rename(&root, temp.path().join("old")).unwrap();
    symlink(temp.path(), &root).unwrap();
    service.refresh_installed_apps().unwrap();
    assert_eq!(
        service.list_app_scan_folders().unwrap()[0].status,
        ScanStatus::Unavailable
    );
}
