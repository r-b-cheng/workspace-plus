use std::sync::Arc;

use rusqlite::{params, Connection};
use serde_json::{from_value, json, Value};
use workspace_hub_lib::domain::{Canvas, CanvasScene, CanvasSceneElement};
use workspace_hub_lib::{AppService, MockPlatformAdapter};

// Bypass the current serializer so a scene upgrade cannot silently upgrade the fixture too.
fn write_v1(conn: &Connection, workspace_id: &str, app_id: &str) -> rusqlite::Result<()> {
    let created = "2026-08-21T10:00:00Z";
    let resource = json!({"kind": "workspace-resource", "workspaceAppId": app_id});
    conn.execute(
        "INSERT INTO canvas_nodes
         (id, workspace_id, node_type, content_markdown, x, y, width, height, z_index,
          metadata_json, created_at, updated_at) VALUES
         ('resource', ?1, 'app_note', NULL, -312.5, 40, 292, 86, 0, ?2, ?3, ?3),
         ('note', ?1, 'sticky', '核对旧稿', 42, 90.25, 280, 174, 1, ?4, ?3, ?3)",
        params![
            workspace_id,
            resource.to_string(),
            created,
            r#"{"kind":"studio-card"}"#
        ],
    )?;
    conn.execute(
        "INSERT INTO canvas_edges
         (id, workspace_id, source_node_id, target_node_id, label, edge_type,
          metadata_json, created_at, updated_at)
         VALUES ('link', ?1, 'resource', 'note', '参考', 'smoothstep', ?2, ?3, ?3)",
        params![
            workspace_id,
            r#"{"markerEnd":"arrowclosed","sourceHandle":"right","targetHandle":"left"}"#,
            created
        ],
    )?;
    let scene = json!({
        "version": 1,
        "elements": [
            {"id":"box", "type":"rect", "x":-12.5, "y":320, "width":200, "height":80,
             "color":"#123456", "strokeWidth":2},
            {"id":"caption", "type":"text", "x":12, "y":340, "text":"第一版", "fontSize":18}
        ]
    });
    conn.execute(
        "INSERT INTO canvas_scenes (workspace_id, scene_json, updated_at) VALUES (?1, ?2, ?3)",
        params![workspace_id, scene.to_string(), created],
    )?;
    Ok(())
}

fn check_cards_and_link(canvas: &Canvas, app_id: &str) -> anyhow::Result<()> {
    let [resource, note] = canvas.nodes.as_slice() else {
        anyhow::bail!("expected the original resource card and sticky note");
    };
    assert_eq!(resource.id, "resource");
    assert_eq!(resource.node_type, "app_note");
    assert_eq!((resource.x, resource.y), (-312.5, 40.0));
    assert_eq!((resource.width, resource.height), (Some(292.0), Some(86.0)));
    let binding: Value = serde_json::from_str(resource.metadata_json.as_deref().unwrap())?;
    assert_eq!(binding["kind"], "workspace-resource");
    assert_eq!(binding["workspaceAppId"], app_id);
    assert_eq!(note.id, "note");
    assert_eq!(note.node_type, "sticky");
    assert_eq!((note.x, note.y), (42.0, 90.25));
    assert_eq!((note.width, note.height), (Some(280.0), Some(174.0)));
    assert_eq!(note.content_markdown.as_deref(), Some("核对旧稿"));
    let metadata: Value = serde_json::from_str(note.metadata_json.as_deref().unwrap())?;
    assert_eq!(metadata["kind"], "studio-card");
    assert_eq!(canvas.edges.len(), 1);
    let edge = &canvas.edges[0];
    assert_eq!(edge.id, "link");
    assert_eq!(edge.source_node_id, resource.id);
    assert_eq!(edge.target_node_id, note.id);
    assert_eq!(edge.label.as_deref(), Some("参考"));
    assert_eq!(edge.edge_type, "smoothstep");
    let handles: Value = serde_json::from_str(edge.metadata_json.as_deref().unwrap())?;
    assert_eq!(handles["markerEnd"], "arrowclosed");
    assert_eq!(handles["sourceHandle"], "right");
    assert_eq!(handles["targetHandle"], "left");
    Ok(())
}

#[test]
fn v1_canvas_keeps_cards_links_and_drawings_after_style_edit_and_restart() -> anyhow::Result<()> {
    let root = tempfile::tempdir()?;
    let open = || AppService::open(root.path(), Arc::new(MockPlatformAdapter::new()));
    let service = open()?;
    let workspace = service.create_workspace("旧画布", None, None, None)?;
    service.refresh_installed_apps()?;
    let installed = service.search_installed_apps("notepad", None)?.remove(0);
    let app = service.launch_workspace_app(&workspace.id, &installed.id)?;
    let db = service.paths().db_path.clone();
    drop(service);
    write_v1(&Connection::open(&db)?, &workspace.id, &app.id)?;

    let service = open()?;
    let mut canvas = service.get_canvas(&workspace.id)?;
    check_cards_and_link(&canvas, &app.id)?;
    let [CanvasSceneElement::Rect(rect), CanvasSceneElement::Text(text)] =
        canvas.scene.elements.as_mut_slice()
    else {
        anyhow::bail!("expected both v1 drawings in their original order");
    };
    assert_eq!(rect.id, "box");
    assert_eq!(
        (rect.x, rect.y, rect.width, rect.height),
        (-12.5, 320.0, 200.0, 80.0)
    );
    assert_eq!(rect.color.as_deref(), Some("#123456"));
    assert_eq!(rect.stroke_width, Some(2.0));
    assert_eq!(text.id, "caption");
    assert_eq!((text.x, text.y), (12.0, 340.0));
    assert_eq!(text.text, "第一版");
    assert_eq!(text.font_size, Some(18.0));
    rect.fill = Some("#fedcba".into());
    rect.stroke_width = Some(4.0);
    text.font_size = Some(24.0);
    service.save_canvas(
        &workspace.id,
        from_value(json!(canvas.nodes))?,
        from_value(json!(canvas.edges))?,
        Some(canvas.scene.clone()),
    )?;
    drop(service);

    // Reading normalizes the version, so also verify what the writer put on disk.
    let raw: String = Connection::open(&db)?.query_row(
        "SELECT scene_json FROM canvas_scenes WHERE workspace_id = ?1",
        [&workspace.id],
        |row| row.get(0),
    )?;
    let stored: Value = serde_json::from_str(&raw)?;
    assert_eq!(stored["version"], CanvasScene::empty().version);

    let reopened = open()?;
    let restored = reopened.get_canvas(&workspace.id)?;
    check_cards_and_link(&restored, &app.id)?;
    assert_eq!(restored.scene.version, CanvasScene::empty().version);
    assert_eq!(restored.scene.elements, canvas.scene.elements);
    let apps = reopened.list_workspace_apps(&workspace.id)?;
    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].id, app.id);
    assert_eq!(apps[0].installed_app_id, installed.id);
    Ok(())
}
