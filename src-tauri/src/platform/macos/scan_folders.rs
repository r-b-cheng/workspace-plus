//! Additional, user-selected application directories. Default system scans stay shallow.
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::logic::scanned_from_bundle;
use crate::platform::{PlatformError, ScannedApp};

const MAX_DEPTH: usize = 6;
const MAX_ENTRIES: usize = 20_000;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ScanStatus {
    Complete,
    Partial,
    Unavailable,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct AppScanFolder {
    pub path: String,
    pub status: ScanStatus,
}

fn is_bundle(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
}

fn valid_root(path: &Path) -> bool {
    path.is_absolute() && path.parent().is_some() && !path.ancestors().any(is_bundle)
}

impl AppScanFolder {
    pub(crate) fn new(path: &str) -> Result<Self, PlatformError> {
        let invalid = || PlatformError::invalid_target("select a directory outside an app bundle");
        let path = Path::new(path);
        if !valid_root(path) || path.is_symlink() {
            return Err(invalid());
        }
        let canonical = path.canonicalize().map_err(|_| invalid())?;
        if !valid_root(&canonical) || !canonical.is_dir() {
            return Err(invalid());
        }
        Ok(Self {
            path: canonical.to_str().ok_or_else(invalid)?.to_owned(),
            status: ScanStatus::Unavailable,
        })
    }

    pub(crate) fn scan(&mut self, apps: &mut Vec<ScannedApp>) {
        let root = PathBuf::from(&self.path);
        // A saved mount point or one of its ancestors may now be a symlink.
        if !valid_root(&root) || root.canonicalize().as_ref().ok() != Some(&root) {
            self.status = ScanStatus::Unavailable;
            return;
        }
        self.status = ScanStatus::Complete;
        let mut pending = VecDeque::from([(root, 0)]);
        let mut remaining = MAX_ENTRIES;
        while let Some((dir, depth)) = pending.pop_front() {
            let Ok(entries) = fs::read_dir(dir) else {
                self.status = if depth == 0 {
                    ScanStatus::Unavailable
                } else {
                    ScanStatus::Partial
                };
                continue;
            };
            for entry in entries {
                if remaining == 0 {
                    self.status = ScanStatus::Partial;
                    return;
                }
                remaining -= 1;
                let Ok(entry) = entry else {
                    self.status = ScanStatus::Partial;
                    continue;
                };
                let Ok(kind) = entry.file_type() else {
                    self.status = ScanStatus::Partial;
                    continue;
                };
                // DirEntry::file_type does not follow symlinks.
                if !kind.is_dir() || entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                let path = entry.path();
                if is_bundle(&path) {
                    if path.join("Contents").is_symlink() {
                        self.status = ScanStatus::Partial;
                        continue;
                    }
                    if let Some(app) = scanned_from_bundle(&path, "common_path") {
                        apps.push(app);
                    }
                } else if depth < MAX_DEPTH {
                    pending.push_back((path, depth + 1));
                } else {
                    self.status = ScanStatus::Partial;
                }
            }
        }
    }
}
