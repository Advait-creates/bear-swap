import { getDatabase } from "@/lib/db";
import { handleJoinRoom } from "@/lib/room-handlers";

export async function POST(request: Request) {
  return handleJoinRoom(request, await getDatabase());
}
