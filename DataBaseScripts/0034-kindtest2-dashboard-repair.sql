-- Apply only to the KINDTEST2UBD company database.
-- This creates the missing Direct Routing source schema without copying another
-- company's records, then fixes the deployed Teams dashboard procedure queries.
USE `KINDTEST2UBD`;

CREATE TABLE IF NOT EXISTS `direct_routing_calls` (
  `tenant_code` varchar(50) DEFAULT NULL,
  `id` varchar(100) DEFAULT NULL,
  `user_principal_name` varchar(150) DEFAULT NULL,
  `call_type` varchar(50) DEFAULT NULL,
  `caller_number` varchar(50) DEFAULT NULL,
  `callee_number` varchar(50) DEFAULT NULL,
  `start_date_time` datetime DEFAULT NULL,
  `end_date_time` datetime DEFAULT NULL,
  `duration_seconds` int DEFAULT NULL,
  `successful_call` tinyint(1) DEFAULT NULL,
  `final_sip_code` int DEFAULT NULL,
  `final_sip_code_phrase` varchar(255) DEFAULT NULL,
  `trunk_fqdn` varchar(150) DEFAULT NULL,
  `media_path_location` varchar(100) DEFAULT NULL,
  `signaling_location` varchar(100) DEFAULT NULL,
  `media_bypass_enabled` tinyint(1) DEFAULT NULL,
  `correlation_id` varchar(100) DEFAULT NULL,
  `client_version` varchar(100) DEFAULT NULL,
  `connection_type` varchar(50) DEFAULT NULL,
  `data_scope_id` bigint unsigned DEFAULT NULL,
  KEY `idx_direct_routing_scope_filter` (`data_scope_id`, `tenant_code`, `start_date_time`),
  KEY `idx_direct_routing_tenant_date` (`tenant_code`, `start_date_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS `km_add_pstn_data_scope_column`;

DELIMITER $$

CREATE PROCEDURE `km_add_pstn_data_scope_column`()
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
            AND table_name = 'pstn_calls'
            AND column_name = 'data_scope_id'
    ) THEN
        ALTER TABLE `pstn_calls`
            ADD COLUMN `data_scope_id` bigint unsigned DEFAULT NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.statistics
        WHERE table_schema = DATABASE()
            AND table_name = 'pstn_calls'
            AND index_name = 'idx_pstn_scope_filter'
    ) THEN
        ALTER TABLE `pstn_calls`
            ADD KEY `idx_pstn_scope_filter` (`data_scope_id`, `tenant_code`, `start_date_time`);
    END IF;
END$$

CALL `km_add_pstn_data_scope_column`()$$
DROP PROCEDURE `km_add_pstn_data_scope_column`$$

DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_dash_Teams_Calls_By_Hour`;

DELIMITER $$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Teams_Calls_By_Hour`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT
            CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 18000 AS SIGNED) AS time,
            CAST(120 AS SIGNED) AS llamadas
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 14400 AS SIGNED), 185
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 10800 AS SIGNED), 240
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 7200 AS SIGNED), 195
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 3600 AS SIGNED), 310
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 AS SIGNED), 260
        ORDER BY time;
    ELSE
        WITH resultados AS (
            SELECT
                CAST(FLOOR(UNIX_TIMESTAMP(c.start_date_time) / 3600) * 3600 AS SIGNED) AS time,
                CAST(COUNT(*) AS SIGNED) AS llamadas
            FROM teams_call_records c
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR c.tenant_code = p_tenant)
                AND (p_date_from IS NULL OR c.start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR c.start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR c.`data_scope_id` = p_scope_id)
            GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(c.start_date_time) / 3600) * 3600 AS SIGNED)
        )
        SELECT time, llamadas
        FROM resultados
        UNION ALL
        SELECT
            CAST(FLOOR(COALESCE(UNIX_TIMESTAMP(p_date_from), UNIX_TIMESTAMP(p_date_to), UNIX_TIMESTAMP()) / 3600) * 3600 AS SIGNED),
            CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY time;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Voice_Duration_Trend`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Voice_Duration_Trend`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT
            CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 18000 AS SIGNED) AS time,
            CAST(5 AS SIGNED) AS `Teams Internal`
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 14400 AS SIGNED), 8
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 10800 AS SIGNED), 6
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 7200 AS SIGNED), 12
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 - 3600 AS SIGNED), 9
        UNION ALL SELECT CAST(FLOOR(UNIX_TIMESTAMP() / 3600) * 3600 AS SIGNED), 7
        ORDER BY time;
    ELSE
        WITH resultados AS (
            SELECT
                CAST(FLOOR(UNIX_TIMESTAMP(c.start_date_time) / 3600) * 3600 AS SIGNED) AS time,
                CAST(ROUND(AVG(c.duration_seconds) / 60, 0) AS SIGNED) AS `Teams Internal`
            FROM teams_call_records c
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR c.tenant_code = p_tenant)
                AND (p_date_from IS NULL OR c.start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR c.start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR c.`data_scope_id` = p_scope_id)
                AND c.`type` = 'peerToPeer'
                AND c.has_pstn_participant = 0
                AND c.duration_seconds > 0
            GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(c.start_date_time) / 3600) * 3600 AS SIGNED)
        )
        SELECT time, `Teams Internal`
        FROM resultados
        UNION ALL
        SELECT
            CAST(FLOOR(COALESCE(UNIX_TIMESTAMP(p_date_from), UNIX_TIMESTAMP(p_date_to), UNIX_TIMESTAMP()) / 3600) * 3600 AS SIGNED),
            CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY time;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Call_Success_vs_Failed_Rate`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Call_Success_vs_Failed_Rate`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP() - INTERVAL 5 HOUR) AS time,
            CAST(120 AS SIGNED) AS exitosas,
            CAST(8 AS SIGNED) AS fallidas
        UNION ALL SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP() - INTERVAL 4 HOUR), 150, 12
        UNION ALL SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP() - INTERVAL 3 HOUR), 185, 5
        UNION ALL SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP() - INTERVAL 2 HOUR), 140, 18
        UNION ALL SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP() - INTERVAL 1 HOUR), 210, 9
        UNION ALL SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP()), 175, 7
        ORDER BY time;
    ELSE
        WITH calls AS (
            SELECT start_date_time AS call_time, successful_call AS successful
            FROM direct_routing_calls
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
            UNION ALL
            SELECT start_date_time AS call_time, successful AS successful
            FROM pstn_calls
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
            UNION ALL
            SELECT start_date_time AS call_time, 1 AS successful
            FROM teams_call_records
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND Type IN ('peerToPeer', 'groupCall')
        ),
        resultados AS (
            SELECT
                CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED) AS time,
                CAST(SUM(CASE WHEN successful = 1 THEN 1 ELSE 0 END) AS SIGNED) AS exitosas,
                CAST(SUM(CASE WHEN successful = 0 THEN 1 ELSE 0 END) AS SIGNED) AS fallidas
            FROM calls
            GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED)
        )
        SELECT time, exitosas, fallidas
        FROM resultados
        UNION ALL
        SELECT
            CAST(FLOOR(UNIX_TIMESTAMP(COALESCE(p_date_from, p_date_to, UTC_TIMESTAMP())) / 3600) * 3600 AS SIGNED),
            CAST(0 AS SIGNED),
            CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY time;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Direct_Routing_SIP_Codes`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Direct_Routing_SIP_Codes`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT CAST(200 AS SIGNED) AS sip_code, 'OK' AS reason_phrase,
            'Success' AS category, 'Info' AS severity, CAST(1250 AS SIGNED) AS total_calls
        UNION ALL SELECT 403, 'Forbidden', 'Client Error', 'Warning', 12
        UNION ALL SELECT 404, 'Not Found', 'Client Error', 'Warning', 18
        UNION ALL SELECT 408, 'Request Timeout', 'Client Error', 'Warning', 25
        UNION ALL SELECT 486, 'Busy Here', 'Client Error', 'Info', 85
        UNION ALL SELECT 487, 'Request Terminated', 'Client Error', 'Info', 42
        UNION ALL SELECT 500, 'Server Internal Error', 'Server Error', 'Error', 8
        UNION ALL SELECT 503, 'Service Unavailable', 'Server Error', 'Error', 15
        ORDER BY sip_code;
    ELSE
        WITH resultados AS (
            SELECT
                d.final_sip_code AS sip_code,
                COALESCE(s.reason_phrase, 'Unknown') AS reason_phrase,
                s.category,
                s.severity,
                CAST(COUNT(*) AS SIGNED) AS total_calls
            FROM direct_routing_calls d
            LEFT JOIN sip_codes s ON d.final_sip_code = s.sip_code
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR d.tenant_code = p_tenant)
                AND (p_date_from IS NULL OR d.start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR d.start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR d.data_scope_id = p_scope_id)
            GROUP BY d.final_sip_code, s.reason_phrase, s.category, s.severity
        )
        SELECT sip_code, reason_phrase, category, severity, total_calls
        FROM resultados
        UNION ALL
        SELECT CAST(0 AS SIGNED), 'Unknown', NULL, NULL, CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY sip_code;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Direct_Routing_Top_SIP_Errors`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Direct_Routing_Top_SIP_Errors`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT CAST(486 AS SIGNED) AS sip_code, 'Busy Here' AS sip_description,
            'Client Error' AS category, CAST(85 AS SIGNED) AS total_calls
        UNION ALL SELECT 487, 'Request Terminated', 'Client Error', 42
        UNION ALL SELECT 408, 'Request Timeout', 'Client Error', 25
        UNION ALL SELECT 404, 'Not Found', 'Client Error', 18
        UNION ALL SELECT 503, 'Service Unavailable', 'Server Error', 15
        UNION ALL SELECT 403, 'Forbidden', 'Client Error', 12
        UNION ALL SELECT 500, 'Server Internal Error', 'Server Error', 8
        UNION ALL SELECT 603, 'Decline', 'Global Failure', 5
        ORDER BY total_calls DESC;
    ELSE
        WITH resultados AS (
            SELECT
                d.final_sip_code AS sip_code,
                COALESCE(s.reason_phrase, 'Unknown SIP Code') AS sip_description,
                s.category,
                CAST(COUNT(*) AS SIGNED) AS total_calls
            FROM direct_routing_calls d
            LEFT JOIN sip_codes s ON d.final_sip_code = s.sip_code
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR d.tenant_code = p_tenant)
                AND (p_date_from IS NULL OR d.start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR d.start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR d.data_scope_id = p_scope_id)
                AND d.final_sip_code >= 400
                AND d.final_sip_code < 700
            GROUP BY d.final_sip_code, s.reason_phrase, s.category
        )
        SELECT sip_code, sip_description, category, total_calls
        FROM resultados
        UNION ALL
        SELECT CAST(0 AS SIGNED), 'Unknown SIP Code', NULL, CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY total_calls DESC;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_PSTN_Success_vs_Failed_Calls`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_PSTN_Success_vs_Failed_Calls`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT 'Exitosas' AS call_status, CAST(1850 AS SIGNED) AS total_calls
        UNION ALL SELECT 'Fallidas', CAST(150 AS SIGNED);
    ELSE
        SELECT
            'Exitosas' AS call_status,
            (SELECT COUNT(*) FROM direct_routing_calls
             WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND successful_call = 1)
            +
            (SELECT COUNT(*) FROM pstn_calls
             WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND successful = 1) AS total_calls
        UNION ALL
        SELECT
            'Fallidas' AS call_status,
            (SELECT COUNT(*) FROM direct_routing_calls
             WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND successful_call = 0)
            +
            (SELECT COUNT(*) FROM pstn_calls
             WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND successful = 0) AS total_calls;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Direct_Routing_Media_Bypass`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Direct_Routing_Media_Bypass`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT 'Con Media Bypass' AS estado, CAST(1450 AS SIGNED) AS llamadas
        UNION ALL SELECT 'Sin Media Bypass', CAST(550 AS SIGNED)
        ORDER BY llamadas DESC;
    ELSE
        WITH resultados AS (
            SELECT
                CASE WHEN media_bypass_enabled = 1 THEN 'Con Media Bypass'
                    ELSE 'Sin Media Bypass' END AS estado,
                CAST(COUNT(*) AS SIGNED) AS llamadas
            FROM direct_routing_calls
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
            GROUP BY CASE WHEN media_bypass_enabled = 1 THEN 'Con Media Bypass'
                ELSE 'Sin Media Bypass' END
        )
        SELECT estado, llamadas FROM resultados
        UNION ALL
        SELECT 'Con Media Bypass', CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        UNION ALL
        SELECT 'Sin Media Bypass', CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY llamadas DESC;
    END IF;
END$$

DROP PROCEDURE IF EXISTS `sp_dash_Direct_Routing_Trunks`$$

CREATE DEFINER=`KINDTEST2`@`%` PROCEDURE `sp_dash_Direct_Routing_Trunks`(
    IN p_tenant VARCHAR(100),
    IN p_date_from DATETIME,
    IN p_date_to DATETIME,
    IN p_scope_id BIGINT
)
BEGIN
    IF p_tenant IS NULL
        AND p_date_from IS NULL
        AND p_date_to IS NULL
        AND p_scope_id IS NULL THEN
        SELECT 'sbc01.example.com' AS SBC, CAST(1250 AS SIGNED) AS `Total Calls`
        UNION ALL SELECT 'sbc02.example.com', 980
        UNION ALL SELECT 'sbc03.example.com', 750
        UNION ALL SELECT 'sbc04.example.com', 420
        UNION ALL SELECT 'sbc05.example.com', 180
        ORDER BY `Total Calls` DESC;
    ELSE
        WITH resultados AS (
            SELECT trunk_fqdn AS SBC, CAST(COUNT(*) AS SIGNED) AS `Total Calls`
            FROM direct_routing_calls
            WHERE (p_tenant IS NULL OR p_tenant IN ('*', 'All') OR tenant_code = p_tenant)
                AND (p_date_from IS NULL OR start_date_time >= p_date_from)
                AND (p_date_to IS NULL OR start_date_time <= p_date_to)
                AND (p_scope_id IS NULL OR data_scope_id = p_scope_id)
                AND trunk_fqdn IS NOT NULL
                AND trunk_fqdn <> ''
            GROUP BY trunk_fqdn
        )
        SELECT SBC, `Total Calls` FROM resultados
        UNION ALL
        SELECT 'Sin datos', CAST(0 AS SIGNED)
        WHERE NOT EXISTS (SELECT 1 FROM resultados)
        ORDER BY `Total Calls` DESC;
    END IF;
END$$

DELIMITER ;
