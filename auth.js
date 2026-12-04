import jwt from "jsonwebtoken";
import db from "./database.js";

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({
      message: "Authentication required"
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({
      message: "Invalid or expired token"
    });
  }

  const user = db.prepare(`
    SELECT id, name, email, role, active
    FROM users
    WHERE id = ?
  `).get(decoded.id);

  if (!user || user.active !== 1) {
    return res.status(401).json({
      message: "User account is inactive or no longer exists"
    });
  }

  req.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };

  next();
}
