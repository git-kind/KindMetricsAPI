-- Apply to the central KindMetrics database that owns dashboard_panels.
-- Required on existing installations to persist a lower minH from the dashboard layout editor.
-- Apply 0015-dashboard-panel-half-row-height.sql afterward to enable half-row increments.
DELIMITER $$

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
          h INT UNSIGNED PATH '$.gridH',
          min_h INT UNSIGNED PATH '$.minH' NULL ON EMPTY,
          version INT UNSIGNED PATH '$.expectedVersion'
        )) j
        LEFT JOIN dashboard_panels p ON p.guid = j.guid AND p.tab_id = v_tab
        WHERE p.id IS NULL OR p.version <> j.version OR j.w = 0 OR j.h = 0
          OR j.x + j.w > 12 OR j.w < p.min_w
          OR COALESCE(j.min_h, p.min_h) = 0 OR COALESCE(j.min_h, p.min_h) > j.h
          OR (p.max_w IS NOT NULL AND j.w > p.max_w)
          OR (p.max_h IS NOT NULL AND j.h > p.max_h)
          OR (p.is_locked = 1 AND (j.x <> p.grid_x OR j.y <> p.grid_y OR j.w <> p.grid_w OR j.h <> p.grid_h))
          OR (p.is_draggable = 0 AND (j.x <> p.grid_x OR j.y <> p.grid_y))
          OR (p.is_resizable = 0 AND (j.w <> p.grid_w OR j.h <> p.grid_h))) > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'INVALID_DASHBOARD_PANEL_LAYOUT';
  END IF;

  IF EXISTS(SELECT 1 FROM JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid', x INT UNSIGNED PATH '$.gridX', y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW', h INT UNSIGNED PATH '$.gridH'
    )) a JOIN JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid', x INT UNSIGNED PATH '$.gridX', y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW', h INT UNSIGNED PATH '$.gridH'
    )) b ON a.guid < b.guid AND a.x < b.x + b.w AND a.x + a.w > b.x
      AND a.y < b.y + b.h AND a.y + a.h > b.y) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DASHBOARD_PANEL_OVERLAP';
  END IF;

  UPDATE dashboard_panels p JOIN JSON_TABLE(p_layout, '$[*]' COLUMNS(
      guid CHAR(36) PATH '$.guid',
      x INT UNSIGNED PATH '$.gridX',
      y INT UNSIGNED PATH '$.gridY',
      w INT UNSIGNED PATH '$.gridW',
      h INT UNSIGNED PATH '$.gridH',
      min_h INT UNSIGNED PATH '$.minH' NULL ON EMPTY
    )) j ON j.guid = p.guid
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

DELIMITER ;
