import { getDatabase } from "@/lib/db";
import { handleDemoRoom } from "@/lib/room-handlers";

export async function POST(request: Request) {
  return handleDemoRoom(request, await getDatabase());
}
