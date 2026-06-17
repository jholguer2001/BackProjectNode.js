import sql from 'mssql';
import dotenv from 'dotenv';

dotenv.config();

const server = process.env.DB_SERVER || 'Pc-Holguer\\SQLEXPRESS';
const salesDb = process.env.DB_NAME_SALES || 'NorthWindDB';
const membershipDb = process.env.DB_NAME_MEMBERSHIP || 'NorthWindUsersDB';
const isTrusted = process.env.DB_TRUSTED_CONNECTION === 'true';
const user = process.env.DB_USER || '';
const password = process.env.DB_PASSWORD || '';

const createConfig = (database: string): sql.config => {
  if (isTrusted) {
    return {
      server,
      database,
      options: {
        encrypt: false,
        trustServerCertificate: true,
        trustedConnection: true,
      },
      driver: 'msnodesqlv8',
    };
  } else {
    return {
      server,
      database,
      user,
      password,
      options: {
        encrypt: false,
        trustServerCertificate: true,
      },
    };
  }
};

export const poolSales = new sql.ConnectionPool(createConfig(salesDb));
export const poolMembership = new sql.ConnectionPool(createConfig(membershipDb));

export const connectDBs = async () => {
  try {
    console.log(`Connecting to SQL Server: ${server}...`);
    await poolSales.connect();
    console.log(`✅ Connected to Sales DB: ${salesDb}`);
    
    await poolMembership.connect();
    console.log(`✅ Connected to Membership DB: ${membershipDb}`);
  } catch (error) {
    console.error('❌ Database connection failed!', error);
    process.exit(1);
  }
};
