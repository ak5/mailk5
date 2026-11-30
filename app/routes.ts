import { index, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  index("dashboard.tsx"),
  route("inboxes", "dashboard.tsx", { id: "inboxes" }),
  route("inboxes/:address", "dashboard.tsx", { id: "inbox" }),
  route("inboxes/:address/messages/:id", "dashboard.tsx", { id: "inbox-message" }),
  route("messages", "dashboard.tsx", { id: "messages" }),
  route("messages/:id", "dashboard.tsx", { id: "message" }),
  route("agents", "dashboard.tsx", { id: "agents" }),
  route("docs", "dashboard.tsx", { id: "docs" }),
  route("preview/:id", "preview.ts"),
] satisfies RouteConfig;
