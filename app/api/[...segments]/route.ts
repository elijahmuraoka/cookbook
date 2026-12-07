import { handle } from "../../../lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ segments: string[] }> };

async function route(request: Request, context: Context) {
  return handle(request, (await context.params).segments);
}

export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE };
