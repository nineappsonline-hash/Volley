export function mobileMessage(
  token: string,
  notification: { id: string; title: string; body: string; link: string | null; type: string },
) {
  // Resolve only local Playza links; never let a notification open an arbitrary host.
  const path = notification.link?.startsWith("/") && !notification.link.startsWith("//")
    ? notification.link : "/community";
  const candidate = new URL(path, "https://playza.life");
  const url = candidate.origin === "https://playza.life" ? candidate.href : "https://playza.life/community";
  return {
    token,
    // A notification payload (rather than data-only) lets Android/iOS display
    // it themselves when the Flutter process is in the background or stopped.
    notification: { title: notification.title, body: notification.body },
    data: { url, type: notification.type, notification_id: notification.id },
    android: {
      priority: "HIGH",
      ttl: "86400s",
      notification: { tag: notification.id, sound: "default" },
    },
    apns: {
      headers: { "apns-priority": "10", "apns-push-type": "alert", "apns-collapse-id": notification.id },
      payload: { aps: { sound: "default" } },
    },
  };
}
