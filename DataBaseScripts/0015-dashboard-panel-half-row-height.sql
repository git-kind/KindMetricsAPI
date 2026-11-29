-- Apply to the central KindMetrics database after 0014.
-- Adds persisted half-row heights while preserving existing panel dimensions.
DELIMITER $$

ALTER TABLE dashboard_panels
  MODIFY grid_h DECIMAL(8,1) UNSIGNED NOT NULL DEFAULT 4,
  MODIFY min_h DECIMAL(8,1) UNSIGNED NOT NULL DEFAULT 2$$

DROP PROCEDURE IF EXISTS sp_dashboard_panel_save_layout$$
CREATE PROCEDURE sp_dashboard_panel_save_layout(
  IN p_dashboard_guid CHAR(36), IN p_tab_guid CHAR(36), IN p_layout JSON, IN p_actor BIGINT UNSIGNED
)
BEGIN
  DECLARE v_tab BIGINT UNSIGNED;
  DECLARE v_count INT UNSIGNED;
  DECLARE v_layout_count INT UNSIGNED;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  IF p_layout IS NULL OR JSON_TYPE(p_layout) <> 'ARRAY' OR p_actor IS NULL THEN
    SIGNAL SQLSTATE '22023' SET MESSAGE_TEXT = 'INVALID_DASHBOARD_PANEL_LAYOUT';
  END IF;

  START TRANSACTION;
  SELECT t.id INTO v_tab FROM dashboard_tabs t
  JOIN dashboards d ON d.id = t.dashboard_id
  WHERE d.guid = p_dashboard_guid AND t.guid = p_tab_guid FOR UPDATE;
  IF v_tab IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_TAB_NOT_FOUND'; END IF;

  SELECT COUNT(*) INTO v_count FROM dashboard_panels WHERE tab_id = v_tab;
  SET v_layout_count = JSON_LENGTH(p_layout);
  IF v_count <> v_layout_count
     OR (SELECT COUNT(DISTINCT j.guid) FROM JSON_TABLE(p_layout, '$[*]' COLUMNS(
          guid CHAR(36) PATH '$.guid'
        )) j) <> v_layout_count
     OR (SELECT COUNT(*) FROM JSON_TABLE(p_layout, '$[*]' COLUMNS(
          guid CHAR(36) PATH '$.guid',
          x INT UNSIGNED PATH '$.gridX',
          y INT UNSIGNED PATH '$.gridY',
          w INT UNSIGNED PATH '$.gridW',
          h DECIMAL(8,1) PATH '$.gridH',
          min_h DECIMAL(8,1) PATH '$.minH' NULL ON EMPTY,
          version INT UNSIGNED PATH '$.expectedVersion'
        )) j
        LEFT JOIN dashboard_panels p ON p.guid = j.guid COLLATE utf8mb4_0900_ai_ci AND p.tab_id = v_tab
        WHERE p.id IS NULL OR p.version <> j.version OR j.w = 0 OR j.h < 0.5
          OR j.x + j.w > 12 OR j.w < p.min_w
          OR COALESCE(j.min_h, p.min_h) < 0.5 OR COALESCE(j.min_h, p.min_h) > j.h
          OR MOD(j.h * 10, 5) <> 0 OR MOD(COALESCE(j.min_h, p.min_h) * 10, 5) <> 0
          OR (p.max_w IS NOT NULL AND j.w > p.max_w)
          OR (p.max_h IS NOT NULL AND j.h > p.max_h)
          OR (p.is_locked = 1 AND (j.x <> p.grid_x OR j.y <> p.grid_y OR j.w <> p.grid_w OR j.h <> p.grid_h))
          OR (p.is_draggable = 0 AND (j.x <> p.grid_x OR j.y <> p.grid_y))
          OR (p.is_resizable = 0 AND (j.w <> p.grid_w OR j.h <> p.grid_h))) > 0 THEN
    SIGNAL SQLSTATE '22023' SET MESSAGE_TEXT = 'INVALID_DASHBOARD_PANEL_LAYOUT';
  END IF;

  IF EXISTS(SELECT 1 FROM JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid', x INT UNSIGNED PATH '$.gridX', y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW', h DECIMAL(8,1) PATH '$.gridH'
    )) a JOIN JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid', x INT UNSIGNED PATH '$.gridX', y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW', h DECIMAL(8,1) PATH '$.gridH'
    )) b ON a.guid < b.guid AND a.x < b.x + b.w AND a.x + a.w > b.x
      AND a.y < b.y + b.h AND a.y + a.h > b.y) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_OVERLAP';
  END IF;

  UPDATE dashboard_panels p JOIN JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid',
      x INT UNSIGNED PATH '$.gridX',
      y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW',
      h DECIMAL(8,1) PATH '$.gridH',
      min_h DECIMAL(8,1) PATH '$.minH' NULL ON EMPTY
    )) j ON j.guid COLLATE utf8mb4_0900_ai_ci = p.guid
  SET p.grid_x = j.x, p.grid_y = j.y, p.grid_w = j.w, p.grid_h = j.h,
      p.min_h = COALESCE(j.min_h, p.min_h),
      p.version = p.version + 1, p.updated_by = p_actor, p.updated_at = CURRENT_TIMESTAMP(3)
  WHERE p.tab_id = v_tab;

  COMMIT;
  SELECT p.*, dp.guid AS dashboard_procedure_guid
  FROM dashboard_panels p
  LEFT JOIN dashboard_procedures dp ON dp.id = p.dashboard_procedure_id
  WHERE p.tab_id = v_tab ORDER BY p.grid_y, p.grid_x, p.sort_order;
END$$

DROP PROCEDURE IF EXISTS sp_dashboard_panel_move$$
CREATE PROCEDURE sp_dashboard_panel_move(
  IN p_dashboard_guid CHAR(36), IN p_source_tab_guid CHAR(36), IN p_panel_guid CHAR(36),
  IN p_target_tab_guid CHAR(36), IN p_x INT UNSIGNED, IN p_y INT UNSIGNED,
  IN p_expected INT UNSIGNED, IN p_actor BIGINT UNSIGNED
)
BEGIN
  DECLARE v_panel BIGINT UNSIGNED;
  DECLARE v_source BIGINT UNSIGNED;
  DECLARE v_target BIGINT UNSIGNED;
  DECLARE v_version INT UNSIGNED;
  DECLARE v_w INT UNSIGNED;
  DECLARE v_h DECIMAL(8,1);
  DECLARE v_locked TINYINT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  START TRANSACTION;
  SELECT t.id INTO v_source FROM dashboard_tabs t JOIN dashboards d ON d.id = t.dashboard_id
  WHERE t.guid = p_source_tab_guid AND d.guid = p_dashboard_guid FOR UPDATE;
  SELECT t.id INTO v_target FROM dashboard_tabs t JOIN dashboards d ON d.id = t.dashboard_id
  WHERE d.guid = p_dashboard_guid AND t.guid = p_target_tab_guid AND t.status = 'ACTIVE' FOR UPDATE;
  SELECT p.id, p.version, p.grid_w, p.grid_h, p.is_locked
  INTO v_panel, v_version, v_w, v_h, v_locked
  FROM dashboard_panels p WHERE p.guid = p_panel_guid AND p.tab_id = v_source FOR UPDATE;

  IF v_panel IS NULL OR v_target IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_MOVE_INVALID'; END IF;
  IF v_version <> p_expected THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_VERSION_CONFLICT'; END IF;
  IF v_locked = 1 OR (SELECT is_draggable FROM dashboard_panels WHERE id = v_panel) = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_LOCKED';
  END IF;
  IF p_x + v_w > 12 OR EXISTS(SELECT 1 FROM dashboard_panels p WHERE p.tab_id = v_target AND p.id <> v_panel
    AND p_x < p.grid_x + p.grid_w AND p_x + v_w > p.grid_x
    AND p_y < p.grid_y + p.grid_h AND p_y + v_h > p.grid_y) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_OVERLAP';
  END IF;

  UPDATE dashboard_panels SET tab_id = v_target, grid_x = p_x, grid_y = p_y,
    version = version + 1, updated_by = p_actor, updated_at = CURRENT_TIMESTAMP(3) WHERE id = v_panel;
  COMMIT;
  SELECT p.*, dp.guid AS dashboard_procedure_guid FROM dashboard_panels p
  LEFT JOIN dashboard_procedures dp ON dp.id = p.dashboard_procedure_id WHERE p.id = v_panel;
END$$

DROP PROCEDURE IF EXISTS sp_dashboard_panel_duplicate$$
CREATE PROCEDURE sp_dashboard_panel_duplicate(
  IN p_dashboard_guid CHAR(36), IN p_tab_guid CHAR(36), IN p_panel_guid CHAR(36), IN p_actor BIGINT UNSIGNED
)
BEGIN
  DECLARE v_tab BIGINT UNSIGNED;
  DECLARE v_id BIGINT UNSIGNED;
  DECLARE v_y INT UNSIGNED;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  START TRANSACTION;
  SELECT p.tab_id, p.grid_y INTO v_tab, v_y FROM dashboard_panels p
  JOIN dashboard_tabs t ON t.id = p.tab_id JOIN dashboards d ON d.id = t.dashboard_id
  WHERE d.guid = p_dashboard_guid AND t.guid = p_tab_guid AND p.guid = p_panel_guid FOR UPDATE;
  IF v_tab IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_NOT_FOUND'; END IF;

  SELECT COALESCE(CEIL(MAX(grid_y + grid_h)), v_y + 1) INTO v_y
  FROM dashboard_panels WHERE tab_id = v_tab;
  INSERT INTO dashboard_panels(guid, tab_id, title, description, panel_type, status, grid_x, grid_y, grid_w, grid_h,
    min_w, min_h, max_w, max_h, sort_order, is_collapsed, is_locked, is_visible, is_resizable, is_draggable,
    visualization_config, query_config, display_config, dashboard_procedure_id, procedure_params,
    execution_timeout_seconds, version, created_by)
  SELECT UUID(), tab_id, LEFT(CONCAT(title, ' (copy)'), 200), description, panel_type, 'ACTIVE', grid_x, v_y,
    grid_w, grid_h, min_w, min_h, max_w, max_h, sort_order + 1, is_collapsed, 0, is_visible, is_resizable, is_draggable,
    visualization_config, query_config, display_config, dashboard_procedure_id, procedure_params,
    execution_timeout_seconds, 1, p_actor
  FROM dashboard_panels WHERE guid = p_panel_guid AND tab_id = v_tab;
  SET v_id = LAST_INSERT_ID();

  COMMIT;
  SELECT p.*, dp.guid AS dashboard_procedure_guid FROM dashboard_panels p
  LEFT JOIN dashboard_procedures dp ON dp.id = p.dashboard_procedure_id WHERE p.id = v_id;
END$$

DELIMITER ;
