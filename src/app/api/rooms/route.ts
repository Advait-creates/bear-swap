import { getDatabase } from "@/lib/db";
import { handleCreateRoom } from "@/lib/room-handlers";

export async function POST(request: Request) {
  return handleCreateRoom(request, await getDatabase());
}
