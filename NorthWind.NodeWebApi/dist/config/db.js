"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectDBs = exports.poolMembership = exports.poolSales = void 0;
const mssql_1 = __importDefault(require("mssql"));
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const server = process.env.DB_SERVER || 'Pc-Holguer\\SQLEXPRESS';
const salesDb = process.env.DB_NAME_SALES || 'NorthWindDB';
const membershipDb = process.env.DB_NAME_MEMBERSHIP || 'NorthWindUsersDB';
const isTrusted = process.env.DB_TRUSTED_CONNECTION === 'true';
const user = process.env.DB_USER || '';
const password = process.env.DB_PASSWORD || '';
const createConfig = (database) => {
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
    }
    else {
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
exports.poolSales = new mssql_1.default.ConnectionPool(createConfig(salesDb));
exports.poolMembership = new mssql_1.default.ConnectionPool(createConfig(membershipDb));
const connectDBs = async () => {
    try {
        console.log(`Connecting to SQL Server: ${server}...`);
        await exports.poolSales.connect();
        console.log(`✅ Connected to Sales DB: ${salesDb}`);
        await exports.poolMembership.connect();
        console.log(`✅ Connected to Membership DB: ${membershipDb}`);
    }
    catch (error) {
        console.error('❌ Database connection failed!', error);
        process.exit(1);
    }
};
exports.connectDBs = connectDBs;
