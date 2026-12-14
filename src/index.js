import { DurableObject } from "cloudflare:workers";

export class WhodisRoom extends DurableObject {
  async fetch() {
    return new Response("Whodis room ready");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/ping") {
      return new Response("Whodis backend is live");
    }
    return env.ASSETS.fetch(request);
  }
};
