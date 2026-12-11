import { coachEmail, currentCoach, mailConfigured, sendMail } from "@/lib/server/ct";
import { fail, ok, readJson, str, UUID } from "../../ct/public/_shared";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Envoie un devis (PDF en pièce jointe) par email, depuis la boîte du coach. */
export async function POST(req: Request) {
  const c = await currentCoach();
  if (!c) return fail("Réservé au coach.", 401);
  if (!mailConfigured()) return fail("L'envoi d'emails n'est pas encore activé sur le site (adresse Gmail et mot de passe d'application à ajouter dans Vercel).", 503);

  const body = await readJson(req);
  const quoteId = str(body.quoteId, 40);
  const to = str(body.to, 160).toLowerCase();
  const message = str(body.message, 2000);
  const pdf = typeof body.pdf === "string" ? body.pdf : "";
  if (!UUID.test(quoteId)) return fail("Devis introuvable.");
  if (!EMAIL.test(to)) return fail("Adresse email invalide.");
  if (!pdf || pdf.length > 4_000_000) return fail("PDF manquant ou trop lourd.");

  // Le devis doit appartenir au coach connecté (vérifié par les règles d'accès de la base)
  const { data: q } = await c.sb.from("quotes").select("id, number, status, total, clients(first_name, last_name)").eq("id", quoteId).maybeSingle();
  if (!q) return fail("Devis introuvable.", 404);
  const cl = (Array.isArray(q.clients) ? q.clients[0] : q.clients) as { first_name: string; last_name: string } | null;
  const who = cl ? `${cl.first_name} ${cl.last_name}` : "client";
  const fileName = (str(body.fileName, 120) || `Devis_${q.number}.pdf`).replace(/[^\w.\-]+/g, "_");

  const subject = `Devis ${q.number} — ${who} — Victor Training`;
  const lines = message || `Bonjour,\n\nVeuillez trouver ci-joint le devis ${q.number} établi pour ${who}.\n\nBien cordialement,\nVictor Geoffroy — Victor Training`;
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1b2230">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0b0e14;padding:18px 24px;color:#fff;font-weight:bold;letter-spacing:3px;font-size:15px">VICTOR <span style="color:#2884fb">TRAINING</span></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.6">${esc(lines).replace(/\n/g, "<br>")}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e6e9ef;color:#7a8394;font-size:12px">Pièce jointe : ${esc(fileName)}</td></tr>
</table></td></tr></table></body></html>`;

  const sent = await sendMail(to, subject, html, lines, {
    attachments: [{ filename: fileName, content: Buffer.from(pdf, "base64"), contentType: "application/pdf" }],
    replyTo: coachEmail() || undefined,
  });
  if (!sent) return fail("L'email n'a pas pu partir. Vérifie l'adresse Gmail et le mot de passe d'application dans Vercel, puis réessaie.", 502);

  if (q.status === "brouillon") await c.sb.from("quotes").update({ status: "envoye" }).eq("id", q.id);
  return ok({ sent: true });
}
