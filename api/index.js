import { createApiApp } from "../server/app.js";

// Vercel Node.js Function entry point (handles all /api/* routes)
const app = createApiApp();
export default app;
