import { Suspense } from "react";
import { RoomScreen } from "../../room-screen";

export default function RoomPage({ params }: PageProps<"/rooms/[code]">) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 py-10 sm:px-6">
          <p className="text-sm font-medium text-accent">bear-swap</p>
          <p className="mt-4 leading-7">Loading the room...</p>
        </main>
      }
    >
      <JoinedRoom params={params} />
    </Suspense>
  );
}

async function JoinedRoom({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomScreen code={code} />;
}
