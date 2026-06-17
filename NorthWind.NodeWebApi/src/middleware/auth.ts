import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'KeyMustBeAtLeast32CharactersLong';

// Lista en memoria para tokens revocados (Logout)
export const tokenBlacklist = new Set<string>();

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    fullName?: string;
    roles: string[];
  };
}

export const authenticateJWT = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (authHeader) {
    const token = authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'Formato de token no válido' });
    }

    if (tokenBlacklist.has(token)) {
      return res.status(401).json({ error: 'Token revocado (sesión cerrada)' });
    }

    jwt.verify(token, JWT_SECRET, (err, decoded: any) => {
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
  } else {
    res.status(401).json({ error: 'No se proporcionó token de autenticación' });
  }
};

export const requireRoles = (allowedRoles: string[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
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
