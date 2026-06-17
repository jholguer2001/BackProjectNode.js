"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireRoles = exports.authenticateJWT = exports.tokenBlacklist = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';
// Lista en memoria para tokens revocados (Logout)
exports.tokenBlacklist = new Set();
const authenticateJWT = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader) {
        const token = authHeader.split(' ')[1];
        if (!token) {
            return res.status(401).json({ error: 'Formato de token no válido' });
        }
        if (exports.tokenBlacklist.has(token)) {
            return res.status(401).json({ error: 'Token revocado (sesión cerrada)' });
        }
        jsonwebtoken_1.default.verify(token, JWT_SECRET, (err, decoded) => {
            if (err) {
                return res.status(401).json({ error: 'Token inválido o expirado' });
            }
            // Mapear claims de C# y de Node
            const id = decoded.sub || decoded['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier'];
            const email = decoded.email || decoded.unique_name || decoded['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'];
            const fullName = decoded.FullName || decoded.Name || decoded.name;
            let rolesRaw = decoded.role || decoded['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/role'] || [];
            if (typeof rolesRaw === 'string') {
                rolesRaw = [rolesRaw];
            }
            req.user = {
                id: id || '',
                email: email || '',
                fullName: fullName || '',
                roles: rolesRaw,
            };
            next();
        });
    }
    else {
        res.status(401).json({ error: 'No se proporcionó token de autenticación' });
    }
};
exports.authenticateJWT = authenticateJWT;
const requireRoles = (allowedRoles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'No autenticado' });
        }
        const hasRole = req.user.roles.some((role) => allowedRoles.includes(role));
        if (!hasRole) {
            return res.status(403).json({ error: 'No autorizado: permisos insuficientes' });
        }
        next();
    };
};
exports.requireRoles = requireRoles;
