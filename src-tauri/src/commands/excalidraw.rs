use std::{io::Write, path::Path};

use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

use crate::AppError;

// Only the native save dialog supplies a destination. Never accept paths over IPC.
#[tauri::command]
pub async fn save_excalidraw_file(
    window: tauri::WebviewWindow,
    json: String,
) -> Result<bool, AppError> {
    if json.len() > 12 * 1024 * 1024 {
        return Err(AppError::validation("导出文件超过 12 MB。"));
    }
    super::run_blocking(move || {
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("导出 Excalidraw 绘图")
            .add_filter("Excalidraw", &["excalidraw"])
            .set_file_name("绘图.excalidraw")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file
            .as_path()
            .ok_or_else(|| AppError::validation("请选择本地文件。"))?;
        write_scene(path, &json)?;
        Ok(true)
    })
    .await
}

fn write_scene(path: &Path, json: &str) -> Result<(), AppError> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("excalidraw"))
    {
        return Err(AppError::validation("文件名需以 .excalidraw 结尾。"));
    }
    let dir = path
        .parent()
        .ok_or_else(|| AppError::validation("请选择有效的文件夹。"))?;
    // Stage beside the destination so a failed write leaves the prior file intact.
    let mut staging = NamedTempFile::new_in(dir)?;
    staging.write_all(json.as_bytes())?;
    staging.as_file().sync_all()?;
    staging
        .persist(path)
        .map_err(|_| AppError::asset_write_failed("保存绘图失败，请检查文件夹权限。"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_only_to_the_chosen_excalidraw_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("绘图.excalidraw");
        let other = dir.path().join("绘图.txt");
        std::fs::write(&other, "keep").unwrap();
        write_scene(&path, "first").unwrap();
        write_scene(&path, "新内容").unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "新内容");
        assert!(write_scene(&other, "replace").is_err());
        assert_eq!(std::fs::read_to_string(other).unwrap(), "keep");
        assert_eq!(dir.path().read_dir().unwrap().count(), 2);
    }
}
