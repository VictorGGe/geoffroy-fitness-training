"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, FileDown, FileText, Mail, Pencil, Plus, Printer, Receipt, Send, Trash2, X } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBlock, Field, Input, LoadingBlock, Modal, Select, Textarea } from "./ui";
import { useToast } from "./toast";
import { cn } from "@/lib/cn";
import { getSupabase } from "@/lib/supabase/client";
import { unwrap, useAsync } from "@/lib/hooks";
import { errorMessage, todayISO } from "@/lib/format";
import {
  addDays,
  defaultConditions,
  eur,
  fmtDateFr,
  lineTotal,
  nextQuoteNumber,
  QUOTE_MAIL_TO,
  QUOTE_PRESETS,
  QUOTE_STATUS,
  QUOTE_VALIDITY_DAYS,
  PAYMENT_METHODS,
  paymentText,
  type QuoteDetails,
  quoteTotal,
  type Quote,
  type QuoteCondition,
  type QuoteItem,
} from "@/lib/quotes";
import type { Client } from "@/lib/types";

/** Onglet « Devis » de la fiche client. */
export function QuotesPanel({ client: clientProp }: { client: Client }) {
  const toast = useToast();
  // Coordonnées enregistrées sur la fiche client (mises à jour à chaque devis)
  const [contact, setContact] = useState({ email: clientProp.email ?? null, phone: clientProp.phone ?? null, address: clientProp.address ?? null });
  const client: Client = { ...clientProp, ...contact };
  const { data, loading, error, reload } = useAsync(async () => {
    const sb = getSupabase();
    const [q, all, acc] = await Promise.all([
      sb.from("quotes").select("*").eq("client_id", client.id).order("issued_on", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("quotes").select("number"),
      sb.from("client_accounts").select("email").eq("client_id", client.id).maybeSingle(),
    ]);
    return {
      quotes: unwrap(q) as Quote[],
      numbers: ((all.data ?? []) as { number: string }[]).map((x) => x.number),
      accountEmail: (acc.data as { email?: string } | null)?.email ?? null,
    };
  }, [client.id]);
  const [editing, setEditing] = useState<Quote | "new" | { copy: Quote } | null>(null);
  const [toDelete, setToDelete] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mailing, setMailing] = useState<Quote | null>(null);

  async function pdf(q: Quote) {
    setBusy(`pdf-${q.id}`);
    try {
      const { exportQuotePdf } = await import("@/lib/quotePdf");
      await exportQuotePdf(q, client);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function setStatus(q: Quote, status: Quote["status"]) {
    const { error: e } = await getSupabase().from("quotes").update({ status }).eq("id", q.id);
    if (e) return toast.error(errorMessage(e));
    reload();
  }

  /** Devis accepté → facture dans Finances (à marquer payée à réception). */
  async function toInvoice(q: Quote) {
    setBusy(`inv-${q.id}`);
    const sb = getSupabase();
    const { data: inv, error: e } = await sb
      .from("invoices")
      .insert({
        client_id: client.id,
        label: q.details?.monthly ? `Devis ${q.number} (1er mois)` : `Devis ${q.number}`,
        number: q.number.replace(/^DEV/, "FAC"),
        amount: q.total,
        issued_on: todayISO(),
        paid: false,
      })
      .select("id")
      .single();
    if (!e && inv) await sb.from("quotes").update({ invoice_id: inv.id, status: "accepte" }).eq("id", q.id);
    setBusy(null);
    if (e) return toast.error(errorMessage(e));
    toast.success("Facture créée dans Finances (en attente de paiement).");
    reload();
  }

  async function remove() {
    if (!toDelete) return;
    setBusy("del");
    const { error: e } = await getSupabase().from("quotes").delete().eq("id", toDelete.id);
    setBusy(null);
    if (e) return toast.error(errorMessage(e));
    setToDelete(null);
    reload();
  }

  if (loading && !data) return <LoadingBlock />;
  if (error) {
    return /quotes|schema cache|does not exist/i.test(error) ? (
      <Card>
        <EmptyState icon={<FileText className="h-6 w-6" />} title="Module devis pas encore installé" text="Exécute le fichier devis.sql dans Supabase → SQL Editor." />
      </Card>
    ) : (
      <ErrorBlock message={error} onRetry={reload} />
    );
  }
  if (!data) return null;

  return (
    <>
      <Card
        title={<span className="inline-flex items-center gap-2"><FileText className="h-4 w-4 text-royal-400" /> Devis</span>}
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Nouveau devis
          </Button>
        }
        padded={false}
      >
        {data.quotes.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-6 w-6" />}
            title="Aucun devis pour ce client"
            text="Choisis une formule ou fais un devis libre : tu obtiens un PDF propre, prêt à imprimer et à signer."
            action={<Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Créer un devis</Button>}
          />
        ) : (
          <ul className="divide-y divide-ink-700/60">
            {data.quotes.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
                <div className="min-w-0 flex-1 basis-52">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-white">{q.number}</p>
                    <Badge tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Badge>
                    {q.invoice_id && <Badge tone="blue"><Receipt className="h-3 w-3" /> Facturé</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-400">
                    {fmtDateFr(q.issued_on)} · {q.items[0]?.label ?? "—"}
                  </p>
                </div>
                <p className="w-28 text-right font-display text-lg font-semibold tabular-nums text-white">
                  {eur(Number(q.total))}
                  {q.details?.monthly && <span className="block text-xs font-normal text-ink-400">par mois{(q.details.months ?? 1) > 1 ? ` · ${q.details.months} mois` : ""}</span>}
                </p>
                <div className="flex items-center gap-1">
                  <Select
                    value={q.status}
                    onChange={(e) => setStatus(q, e.target.value as Quote["status"])}
                    className="h-9 w-[118px] text-sm"
                    aria-label="Statut du devis"
                  >
                    {Object.entries(QUOTE_STATUS).map(([k, v]) => (
                      <option key={k} value={k}>{v.label}</option>
                    ))}
                  </Select>
                  <Button size="sm" variant="secondary" loading={busy === `pdf-${q.id}`} onClick={() => pdf(q)} title="PDF prêt à imprimer">
                    <Printer className="h-4 w-4" /> PDF
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setMailing(q)} title="Envoyer le devis par email">
                    <Mail className="h-4 w-4" /> Envoyer
                  </Button>
                  {q.status === "accepte" && !q.invoice_id && (
                    <Button size="sm" variant="ghost" loading={busy === `inv-${q.id}`} onClick={() => toInvoice(q)} title="Créer la facture dans Finances">
                      <Receipt className="h-4 w-4" /> Facturer
                    </Button>
                  )}
                  <Button size="icon" variant="ghost" onClick={() => setEditing(q)} aria-label="Modifier le devis">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => setEditing({ copy: q })} aria-label="Dupliquer le devis" title="Dupliquer">
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" onClick={() => setToDelete(q)} aria-label="Supprimer le devis" className="hover:text-red-300">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && (
        <QuoteModal
          client={client}
          initial={editing === "new" ? null : "copy" in editing ? editing.copy : editing}
          isCopy={editing !== "new" && "copy" in editing}
          numbers={data.numbers}
          lastQuote={data.quotes[0] ?? null}
          accountEmail={data.accountEmail}
          onClose={() => setEditing(null)}
          onSaved={async (q, then, saved) => {
            setEditing(null);
            setContact(saved);
            reload();
            if (then === "pdf") await pdf(q);
            if (then === "mail") setMailing(q);
          }}
        />
      )}
      {mailing && (
        <SendQuoteModal
          quote={mailing}
          client={client}
          onClose={() => setMailing(null)}
          onSent={() => {
            setMailing(null);
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title="Supprimer ce devis ?"
        message={toDelete ? `${toDelete.number} — ${eur(Number(toDelete.total))}` : ""}
        loading={busy === "del"}
        onConfirm={remove}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */

const SESSION_LINE = "Séance de Personal Training individuelle";
const EMPTY_ITEM: QuoteItem = { label: SESSION_LINE, sub: "", qty: 1, unit_price: 40 };

/** Prestations courantes à ajouter en un clic (prix à compléter si besoin). */
const QUICK_ITEMS: { short: string; item: QuoteItem }[] = [
  { short: "Séance individuelle", item: { label: SESSION_LINE, sub: "Durée et horaires définis avec le Client", qty: 1, unit_price: 40 } },
  { short: "Séance en duo", item: { label: "Séance en duo", sub: "2 personnes, au club", qty: 1, unit_price: 0 } },
  { short: "Programme personnalisé", item: { label: "Programme d'entraînement personnalisé", sub: "Conçu selon les objectifs du Client", qty: 1, unit_price: 0, included: true } },
  { short: "Plan alimentaire", item: { label: "Plan alimentaire personnalisé", sub: "Adapté aux objectifs et aux habitudes du Client", qty: 1, unit_price: 0 } },
  { short: "Bilan complet", item: { label: "Bilan complet", sub: "Objectifs, santé, mesures et tests physiques", qty: 1, unit_price: 0 } },
];

const toNum = (s: string) => {
  const v = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(v) ? v : 0;
};
const show = (v: number) => (Math.round(v * 100) / 100).toString().replace(".", ",");

/** Champ nombre qui accepte la virgule pendant la saisie. */
function NumInput({ value, onChange, ...rest }: { value: number; onChange: (v: number) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange">) {
  const [text, setText] = useState(show(value));
  useEffect(() => {
    if (toNum(text) !== Math.round(value * 100) / 100) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(toNum(e.target.value));
      }}
      {...rest}
    />
  );
}

type Contact = { email: string | null; phone: string | null; address: string | null };

function QuoteModal({
  client,
  initial,
  isCopy,
  numbers,
  lastQuote,
  accountEmail,
  onClose,
  onSaved,
}: {
  client: Client;
  initial: Quote | null;
  isCopy: boolean;
  numbers: string[];
  lastQuote: Quote | null;
  accountEmail: string | null;
  onClose: () => void;
  onSaved: (q: Quote, then: "pdf" | "mail" | null, contact: Contact) => void;
}) {
  const today = todayISO();
  const editingExisting = !!initial && !isCopy;
  const [number, setNumber] = useState(editingExisting ? initial!.number : nextQuoteNumber(numbers, new Date().getFullYear()));
  const [issued, setIssued] = useState(editingExisting ? initial!.issued_on : today);
  const [validUntil, setValidUntil] = useState(editingExisting ? initial!.valid_until : addDays(today, QUOTE_VALIDITY_DAYS));
  const [preset, setPreset] = useState("");
  const [intro, setIntro] = useState(initial?.intro ?? "");
  const [items, setItems] = useState<QuoteItem[]>(initial?.items?.length ? initial.items : [{ ...EMPTY_ITEM }]);
  const [conditions, setConditions] = useState<QuoteCondition[]>(
    initial?.conditions?.length ? initial.conditions : defaultConditions(null, 40, addDays(today, QUOTE_VALIDITY_DAYS)),
  );
  // Coordonnées : celles de la fiche client en priorité
  const [email, setEmail] = useState(client.email ?? initial?.client_email ?? lastQuote?.client_email ?? accountEmail ?? "");
  const [phone, setPhone] = useState(client.phone ?? initial?.client_phone ?? lastQuote?.client_phone ?? "");
  const [address, setAddress] = useState(client.address ?? initial?.client_address ?? lastQuote?.client_address ?? "");
  const [monthly, setMonthly] = useState(!!initial?.details?.monthly);
  const [months, setMonths] = useState(initial?.details?.months ?? 1);
  const [details, setDetails] = useState<QuoteDetails>(() => ({
    payment_methods: (initial ?? lastQuote)?.details?.payment_methods ?? [],
    start_date: editingExisting ? initial?.details?.start_date : undefined,
    deposit: editingExisting ? initial?.details?.deposit : undefined,
    notes: editingExisting ? initial?.details?.notes : undefined,
  }));
  const setD = (patch: Partial<QuoteDetails>) => setDetails((d) => ({ ...d, ...patch }));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState<"save" | "pdf" | "mail" | null>(null);

  const total = useMemo(() => quoteTotal(items), [items]);
  const presetObj = QUOTE_PRESETS.find((p) => p.key === preset) ?? null;
  const sessions = items.filter((i) => !i.included && /séance/i.test(i.label)).reduce((n, i) => n + i.qty, 0);
  const auto = useRef<{ payment?: string; validity?: string }>({});

  // Les conditions générées automatiquement suivent le total, le mode mensuel et la date de validité
  useEffect(() => {
    setConditions((cs) => {
      const pay = paymentText(total, monthly, months);
      const val = defaultConditions(null, total, validUntil).find((c) => c.label === "Validité du devis")!.value;
      const next = cs.map((c) => {
        if (c.label === "Paiement" && (c.value === auto.current.payment || !c.value)) return { ...c, value: pay };
        if (c.label === "Validité du devis" && (c.value === auto.current.validity || !c.value)) return { ...c, value: val };
        return c;
      });
      auto.current = { payment: pay, validity: val };
      return next;
    });
  }, [total, monthly, months, validUntil]);

  function applyPreset(key: string) {
    setPreset(key);
    const p = QUOTE_PRESETS.find((x) => x.key === key);
    if (key === "libre" || !p) {
      if (key !== "libre") return;
      setIntro("");
      setItems([{ ...EMPTY_ITEM }]);
      setMonthly(false);
      setMonths(1);
      const gen = defaultConditions(null, EMPTY_ITEM.unit_price, validUntil);
      auto.current = { payment: gen.find((c) => c.label === "Paiement")!.value, validity: gen.find((c) => c.label === "Validité du devis")!.value };
      setConditions(gen);
      return;
    }
    setIntro(p.intro);
    setItems(p.items.map((i) => ({ ...i })));
    setMonthly(p.monthly);
    setMonths(p.months);
    const gen = defaultConditions(p, quoteTotal(p.items), validUntil);
    auto.current = { payment: gen.find((c) => c.label === "Paiement")!.value, validity: gen.find((c) => c.label === "Validité du devis")!.value };
    setConditions(gen);
  }

  const setItem = (idx: number, patch: Partial<QuoteItem>) => setItems((xs) => xs.map((x, i) => (i === idx ? { ...x, ...patch } : x)));

  async function save(then: "pdf" | "mail" | null) {
    const clean = items.filter((i) => i.label.trim());
    if (!number.trim()) return setErr("Indique un numéro de devis.");
    if (!clean.length) return setErr("Ajoute au moins une ligne (ou choisis une formule).");
    if (clean.some((i) => i.qty <= 0 || (!i.included && i.unit_price < 0))) return setErr("Vérifie les nombres de séances et les prix.");
    setErr(null);
    setSaving(then ?? "save");
    const saved: Contact = { email: email.trim() || null, phone: phone.trim() || null, address: address.trim() || null };
    const m = Math.max(1, Math.round(months) || 1);
    const row = {
      client_id: client.id,
      number: number.trim(),
      issued_on: issued,
      valid_until: validUntil,
      intro: intro.trim() || null,
      client_email: saved.email,
      client_phone: saved.phone,
      client_address: saved.address,
      items: clean.map((i) => ({ label: i.label.trim(), sub: i.sub?.trim() || undefined, qty: i.qty, unit_price: i.included ? 0 : i.unit_price, included: i.included || undefined })),
      conditions: conditions.filter((c) => c.label.trim() || c.value.trim()),
      details: {
        monthly: monthly || undefined,
        months: monthly ? m : undefined,
        start_date: details.start_date || undefined,
        payment_methods: details.payment_methods?.length ? details.payment_methods : undefined,
        deposit: details.deposit && details.deposit > 0 ? Math.round(details.deposit * 100) / 100 : undefined,
        notes: details.notes?.trim() || undefined,
      } satisfies QuoteDetails,
      total: quoteTotal(clean),
    };
    const sb = getSupabase();
    // Les coordonnées sont gardées sur la fiche client pour les prochains devis
    const [res] = await Promise.all([
      editingExisting ? sb.from("quotes").update(row).eq("id", initial!.id).select("*").single() : sb.from("quotes").insert(row).select("*").single(),
      sb.from("clients").update(saved).eq("id", client.id),
    ]);
    setSaving(null);
    if (res.error) {
      return setErr(/duplicate key|unique/i.test(res.error.message) ? `Le numéro ${row.number} existe déjà : choisis-en un autre.` : errorMessage(res.error));
    }
    onSaved(res.data as Quote, then, saved);
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={editingExisting ? `Modifier le devis ${initial!.number}` : `Nouveau devis — ${client.first_name} ${client.last_name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="secondary" loading={saving === "save"} disabled={!!saving} onClick={() => save(null)}>Enregistrer</Button>
          <Button variant="secondary" loading={saving === "mail"} disabled={!!saving} onClick={() => save("mail")}>
            <Mail className="h-4 w-4" /> Enregistrer et envoyer
          </Button>
          <Button loading={saving === "pdf"} disabled={!!saving} onClick={() => save("pdf")}>
            <FileDown className="h-4 w-4" /> Enregistrer et télécharger le PDF
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* 1. Formule */}
        <Field label="Formule" hint="Remplit le devis automatiquement : nombre de séances et prix de la séance. Tout reste modifiable.">
          <Select value={preset} onChange={(e) => applyPreset(e.target.value)}>
            <option value="">{editingExisting ? "Garder les lignes actuelles" : "Choisir une formule…"}</option>
            <option value="libre">Devis libre (mes propres lignes)</option>
            <optgroup label="Séances à l'unité">
              {QUOTE_PRESETS.filter((p) => !p.monthly).map((p) => (
                <option key={p.key} value={p.key}>{p.label}</option>
              ))}
            </optgroup>
            <optgroup label="Formules au mois">
              {QUOTE_PRESETS.filter((p) => p.monthly).map((p) => (
                <option key={p.key} value={p.key}>{p.label} — {eur(quoteTotal(p.items))}/mois</option>
              ))}
            </optgroup>
          </Select>
        </Field>

        {/* 2. Client */}
        <fieldset className="rounded-xl border border-ink-700 p-4">
          <legend className="px-1.5 text-xs font-semibold uppercase tracking-wider text-ink-400">Le client</legend>
          <p className="mb-3 text-sm text-ink-200">
            {client.first_name} {client.last_name.toUpperCase()}
            <span className="ml-2 text-xs text-ink-500">Enregistré sur sa fiche, pré-rempli pour les prochains devis</span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={160} />
            </Field>
            <Field label="Téléphone">
              <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
            </Field>
            <Field label="Adresse" className="sm:col-span-2">
              <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
            </Field>
          </div>
        </fieldset>

        {/* 3. Séances et prix */}
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="label !mb-0">Séances et prix</p>
            <div className="flex items-center gap-1 rounded-xl border border-ink-700 p-1 text-sm">
              {[
                { v: false, l: "Paiement en une fois" },
                { v: true, l: "Par mois" },
              ].map((o) => (
                <button
                  key={o.l}
                  type="button"
                  onClick={() => setMonthly(o.v)}
                  className={cn("rounded-lg px-3 py-1.5 transition", monthly === o.v ? "bg-royal-600 text-white" : "text-ink-300 hover:text-white")}
                >
                  {o.l}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            {items.map((it, idx) => (
              <div key={idx} className="rounded-xl border border-ink-700 bg-ink-900/50 p-3">
                <div className="flex gap-2">
                  <Input value={it.label} onChange={(e) => setItem(idx, { label: e.target.value })} placeholder="Désignation" maxLength={160} className="flex-1" />
                  <Button size="icon" variant="ghost" onClick={() => setItems((xs) => xs.filter((_, i) => i !== idx))} aria-label="Retirer la ligne">
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <Input value={it.sub ?? ""} onChange={(e) => setItem(idx, { sub: e.target.value })} placeholder="Précision (facultatif)" maxLength={200} className="mt-2 h-9 text-sm" />
                <div className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-[120px_140px_auto_1fr]">
                  <Field label={monthly ? "Séances / mois" : "Nb de séances"}>
                    <NumInput value={it.qty} onChange={(v) => setItem(idx, { qty: v })} className="h-9" />
                  </Field>
                  <Field label="Prix / séance (€)">
                    {it.included ? (
                      <Input value="Inclus" disabled className="h-9" />
                    ) : (
                      <NumInput value={it.unit_price} onChange={(v) => setItem(idx, { unit_price: v })} className="h-9" />
                    )}
                  </Field>
                  <label className="flex h-9 items-center gap-2 text-sm text-ink-300">
                    <input type="checkbox" checked={!!it.included} onChange={(e) => setItem(idx, { included: e.target.checked })} className="h-4 w-4 accent-royal-500" />
                    Offert / inclus
                  </label>
                  <p className="text-right text-sm font-semibold tabular-nums text-white">
                    {it.included ? "Inclus" : eur(lineTotal(it))}
                    {monthly && !it.included && <span className="text-xs font-normal text-ink-400"> /mois</span>}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {QUICK_ITEMS.map((q) => (
              <button
                key={q.short}
                type="button"
                onClick={() => setItems((xs) => [...xs, { ...q.item }])}
                className="rounded-full border border-ink-600 px-3 py-1 text-xs text-ink-300 transition hover:border-royal-500 hover:text-white"
              >
                + {q.short}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setItems((xs) => [...xs, { label: "", sub: "", qty: 1, unit_price: 0 }])}
              className="rounded-full border border-dashed border-ink-600 px-3 py-1 text-xs text-ink-300 transition hover:border-royal-500 hover:text-white"
            >
              + Autre ligne
            </button>
          </div>

          <div className="mt-3 rounded-xl border border-royal-500/30 bg-royal-600/10 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-ink-200">
                {monthly ? "Total par mois" : "Total à payer"} <span className="text-xs text-ink-400">(TVA non applicable)</span>
                {sessions > 0 && (
                  <span className="block text-xs text-ink-400">
                    {show(sessions)} séance{sessions > 1 ? "s" : ""}{monthly ? " par mois" : ""}
                  </span>
                )}
              </span>
              <span className="font-display text-2xl font-bold tabular-nums text-white">{eur(total)}</span>
            </div>
            {monthly && (
              <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-royal-500/20 pt-3 text-sm text-ink-200">
                <label className="flex items-center gap-2">
                  Engagement
                  <NumInput value={months} onChange={(v) => setMonths(Math.max(1, Math.round(v) || 1))} className="h-8 w-16 text-center" />
                  mois
                </label>
                {months > 1 && <span className="ml-auto text-ink-300">soit <b className="text-white">{eur(Math.round(total * months * 100) / 100)}</b> au total</span>}
                {months <= 1 && <span className="ml-auto text-xs text-ink-400">1 = sans engagement</span>}
              </div>
            )}
          </div>
        </div>

        {/* 4. Infos pratiques */}
        <fieldset className="rounded-xl border border-ink-700 p-4">
          <legend className="px-1.5 text-xs font-semibold uppercase tracking-wider text-ink-400">Infos pratiques (imprimées sur le devis)</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Début de l'accompagnement">
              <Input type="date" value={details.start_date ?? ""} onChange={(e) => setD({ start_date: e.target.value })} />
            </Field>
            <Field label="Acompte à la signature (€)">
              <NumInput value={details.deposit ?? 0} onChange={(v) => setD({ deposit: v || undefined })} placeholder="Aucun" />
            </Field>
            <div className="sm:col-span-2">
              <p className="label">Moyens de paiement acceptés</p>
              <div className="flex flex-wrap gap-2">
                {PAYMENT_METHODS.map((m) => {
                  const on = (details.payment_methods ?? []).includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setD({ payment_methods: on ? (details.payment_methods ?? []).filter((x) => x !== m) : [...(details.payment_methods ?? []), m] })}
                      className={cn("rounded-full border px-3 py-1.5 text-sm transition", on ? "border-royal-500 bg-royal-600/20 text-white" : "border-ink-600 text-ink-300 hover:border-ink-500")}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label="Notes particulières" className="sm:col-span-2">
              <Textarea value={details.notes ?? ""} onChange={(e) => setD({ notes: e.target.value })} rows={2} maxLength={800} placeholder="Ex. séances le mardi et le jeudi à 18h, premier bilan offert…" />
            </Field>
          </div>
        </fieldset>

        {/* 5. Détails du devis (repliés) */}
        <details className="group rounded-xl border border-ink-700 p-4 [&_summary::-webkit-details-marker]:hidden">
          <summary className="cursor-pointer list-none text-xs font-semibold uppercase tracking-wider text-ink-400 group-open:mb-4">
            Numéro, dates, description et conditions <span className="normal-case tracking-normal text-ink-500">(déjà remplis — modifier)</span>
          </summary>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="N° du devis">
                <Input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} />
              </Field>
              <Field label="Émis le">
                <Input
                  type="date"
                  value={issued}
                  onChange={(e) => {
                    setIssued(e.target.value);
                    if (e.target.value) setValidUntil(addDays(e.target.value, QUOTE_VALIDITY_DAYS));
                  }}
                />
              </Field>
              <Field label="Valable jusqu'au">
                <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
              </Field>
            </div>
            <Field label="Description de la prestation">
              <Textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={2} maxLength={2000} placeholder="Ex. Accompagnement sur mesure : préparation physique pour un trail de 30 km." />
            </Field>
            <div>
              <p className="label">Conditions</p>
              <div className="space-y-2">
                {conditions.map((c, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[170px_1fr_auto]">
                    <Input value={c.label} onChange={(e) => setConditions((cs) => cs.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))} className="h-9 text-sm font-medium" maxLength={60} />
                    <Input
                      value={c.value}
                      onChange={(e) => setConditions((cs) => cs.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                      className="col-span-2 row-start-2 h-9 text-sm sm:col-span-1 sm:row-start-auto"
                      maxLength={300}
                    />
                    <Button size="icon" variant="ghost" className="h-9 w-9 sm:col-start-3 sm:row-start-auto" onClick={() => setConditions((cs) => cs.filter((_, i) => i !== idx))} aria-label="Retirer la condition">
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setConditions((cs) => [...cs, { label: "", value: "" }])}>
                  <Plus className="h-4 w-4" /> Ajouter une condition
                </Button>
                {conditions.length === 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setConditions(defaultConditions(presetObj, total, validUntil))}>
                    Conditions par défaut
                  </Button>
                )}
              </div>
              <p className="mt-2 text-xs text-ink-500">Les conditions générales de vente sont ajoutées automatiquement en page 2 du PDF.</p>
            </div>
          </div>
        </details>

        {err && <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">{err}</p>}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Envoi du devis par email (PDF en pièce jointe)                       */
/* ------------------------------------------------------------------ */

function SendQuoteModal({ quote, client, onClose, onSent }: { quote: Quote; client: Client; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState(QUOTE_MAIL_TO);
  const who = `${client.first_name} ${client.last_name}`;
  const [message, setMessage] = useState(
    `Bonjour,\n\nVeuillez trouver ci-joint le devis ${quote.number} établi pour ${who}.\n\nBien cordialement,\nVictor Geoffroy — Victor Training`,
  );
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send() {
    const dest = to.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dest)) return setErr("Adresse email invalide.");
    setErr(null);
    setSending(true);
    try {
      const { buildQuotePdf } = await import("@/lib/quotePdf");
      const { bytes, fileName } = await buildQuotePdf(quote, client);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const res = await fetch("/api/quote/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quoteId: quote.id, to: dest, message: message.trim(), pdf: btoa(bin), fileName }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error || "L'email n'a pas pu partir.");
      toast.success(`Devis ${quote.number} envoyé à ${dest}.`);
      onSent();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !sending && onClose()}
      title={`Envoyer le devis ${quote.number}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={sending}>Annuler</Button>
          <Button loading={sending} onClick={send}>
            <Send className="h-4 w-4" /> Envoyer
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Envoyer à" hint="Adresse du club par défaut, modifiable.">
          <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} maxLength={160} />
        </Field>
        <Field label="Message">
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={6} maxLength={2000} />
        </Field>
        <p className="flex items-center gap-2 text-sm text-ink-400">
          <FileText className="h-4 w-4 text-royal-400" /> Le PDF du devis est joint automatiquement.
        </p>
        {err && <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">{err}</p>}
      </div>
    </Modal>
  );
}
