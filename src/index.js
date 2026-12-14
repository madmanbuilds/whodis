export { WhodisRoom } from "./room.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function generateRoomCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/ping") {
      return new Response("Whodis backend v3 live");
    }

    if (url.pathname === "/api/rooms" && request.method === "POST") {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateRoomCode();
        const id = env.ROOMS.idFromName(code);
        const stub = env.ROOMS.get(id);
        const initRes = await stub.fetch(
          new Request(`${url.origin}/api/room/${code}/init`, { method: "POST" })
        );
        if (initRes.ok) {
          return Response.json({ code });
        }
      }
      return Response.json({ error: "Could not allocate room. Try again." }, { status: 503 });
    }

    const roomMatch = url.pathname.match(/^\/api\/room\/([A-Za-z]{4})\/(.*)$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const id = env.ROOMS.idFromName(code);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  }
};
