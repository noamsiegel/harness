// Worker entry. Kept apart from index.ts because a Worker module may export only handlers.
import { type Env, handle } from "./index";

export default { fetch: (req: Request, env: Env) => handle(req, env) };
