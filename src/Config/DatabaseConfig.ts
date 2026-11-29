import mysql from 'mysql2/promise';
import 'dotenv/config';

const mysqlSslValue = (process.env.MYSQL_SSL ?? 'false').toLowerCase();
if (!['true', 'false'].includes(mysqlSslValue)) {
  throw new Error('MYSQL_SSL must be true or false');
}

const sharedPoolOptions = {
  host: process.env.MYSQL_HOST ?? '127.0.0.1',
  port: Number(process.env.MYSQL_PORT ?? 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  waitForConnections: true,
  connectionLimit: 10,
  connectTimeout: 5000,
  multipleStatements: false,
  ...(mysqlSslValue === 'true' ? { ssl: {} } : {}),
};

export const pool = mysql.createPool({
  ...sharedPoolOptions,
  database: process.env.MYSQL_DATABASE ?? 'kindmetrics',
});

export const dashboardProcedureSourcePool = mysql.createPool({
  ...sharedPoolOptions,
  database: process.env.MYSQL_DASHBOARD_PROCEDURES_DATABASE ?? 'KindMetricsData',
});
