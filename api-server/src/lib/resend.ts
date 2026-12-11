export const sendDigitalDeliveryEmail = async (input: {
  to: string;
  customerName: string;
  productName: string;
  orderId: string;
  downloadUrl: string;
}) => {
  const apiKey = process.env.RESEND_API_KEY ?? "";
  const from = process.env.RESEND_FROM ?? "";
  if (!apiKey || !from) return false;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: `Your BuyDo download is ready — ${input.productName}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17120f"><h1 style="font-size:28px">Your download is ready</h1><p>Hi ${input.customerName},</p><p>Payment for <strong>${input.productName}</strong> was confirmed.</p><p style="margin:24px 0"><a href="${input.downloadUrl}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#ff8f4a;color:#17120f;text-decoration:none;font-weight:700">Download your files</a></p><p>Order: ${input.orderId}</p><p style="color:#6d635c;font-size:12px">This link expires for security. If it expires, open My Orders on the same device to download again.</p></div>`,
    }),
  });
  if (!response.ok) return false;
  return true;
};
