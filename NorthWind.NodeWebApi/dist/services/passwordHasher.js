"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashIdentityPassword = exports.verifyIdentityPassword = exports.verifyCustomerPassword = exports.hashCustomerPassword = void 0;
const crypto_1 = __importDefault(require("crypto"));
// ----------------------------------------
// CUSTOMER PASSWORD (SHA-256 BASE64)
// ----------------------------------------
const hashCustomerPassword = (password) => {
    return crypto_1.default.createHash('sha256').update(password).digest('base64');
};
exports.hashCustomerPassword = hashCustomerPassword;
const verifyCustomerPassword = (password, hash) => {
    return (0, exports.hashCustomerPassword)(password) === hash;
};
exports.verifyCustomerPassword = verifyCustomerPassword;
// ----------------------------------------
// ASP.NET CORE IDENTITY PASSWORD HASHER V3
// ----------------------------------------
const verifyIdentityPassword = (password, hashedPasswordBase64) => {
    try {
        const buffer = Buffer.from(hashedPasswordBase64, 'base64');
        if (buffer.length < 13)
            return false;
        // Check version (0x01)
        if (buffer[0] !== 0x01)
            return false;
        // Read PRF (bytes 1..4)
        const prf = buffer.readUInt32BE(1);
        // Read Iterations (bytes 5..8)
        const iterations = buffer.readUInt32BE(5);
        // Read Salt Size (bytes 9..12)
        const saltSize = buffer.readUInt32BE(9);
        if (saltSize !== 16 || buffer.length !== 13 + saltSize + 32)
            return false;
        const salt = buffer.subarray(13, 13 + saltSize);
        const subkey = buffer.subarray(13 + saltSize, 13 + saltSize + 32);
        let digest = 'sha256';
        if (prf === 0)
            digest = 'sha1';
        else if (prf === 1)
            digest = 'sha256';
        else if (prf === 2)
            digest = 'sha512';
        else
            return false;
        const actualSubkey = crypto_1.default.pbkdf2Sync(password, salt, iterations, 32, digest);
        return crypto_1.default.timingSafeEqual(subkey, actualSubkey);
    }
    catch (error) {
        console.error('Error verifying ASP.NET Identity password:', error);
        return false;
    }
};
exports.verifyIdentityPassword = verifyIdentityPassword;
const hashIdentityPassword = (password) => {
    const salt = crypto_1.default.randomBytes(16);
    const iterations = 100000;
    const prf = 1; // HMAC-SHA256
    const digest = 'sha256';
    const subkey = crypto_1.default.pbkdf2Sync(password, salt, iterations, 32, digest);
    const buffer = Buffer.alloc(13 + 16 + 32);
    buffer[0] = 0x01; // Version
    buffer.writeUInt32BE(prf, 1);
    buffer.writeUInt32BE(iterations, 5);
    buffer.writeUInt32BE(16, 9); // Salt size
    salt.copy(buffer, 13);
    subkey.copy(buffer, 13 + 16);
    return buffer.toString('base64');
};
exports.hashIdentityPassword = hashIdentityPassword;
