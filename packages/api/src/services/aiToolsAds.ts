import { CHANNEL, ToolError, channelOf, need, obj, str, type AiTool, type ToolContext } from "./aiToolKit";

// Ad sales. Everything here prepares: deals are saved switched off and
// invoices wait for a person to send them in Admin, under Ads.

type Row = Record<string, unknown>;
const DAY = "YYYY-MM-DD";
const dollars = (c: unknown) => Math.round(Number(c ?? 0)) / 100;
const cents = (a: Row, key: string): number => {
  const n = Number(need(a, key));
  if (!Number.isFinite(n) || n <= 0) throw new ToolError(`${key} must be an amount in dollars`);
  return Math.round(n * 100);
};
const CHAN = { ...CHANNEL, description: "Optional. Channel slug or id. Leave out for the whole network (network staff only)." };
const channelId = async (a: Row) => (a.channel ? (await channelOf(a)).id : undefined);
const overview = async (ctx: ToolContext, a: Row) => {
  const id = await channelId(a);
  return (await ctx.api("GET", `/api/adsales/overview${id ? `?channelId=${id}` : ""}`)) as Record<string, Row[]>;
};
const WAITS = "Saved switched off. A person turns it on in Admin, under Ads.";

export const aiAdsTools: AiTool[] = [
  {
    name: "ad_sales_overview",
    description: "Advertisers, sponsorships, pay-per-view campaigns (views and money not billed yet), sent invoices, and invoices prepared and waiting to be sent. Amounts are in dollars.",
    inputSchema: obj({ channel: CHAN }, []),
    run: async (ctx, a) => {
      const o = await overview(ctx, a);
      return {
        advertisers: o.advertisers.map((x) => ({ id: x.id, name: x.name, contact: x.contact_name, email: x.email, phone: x.phone })),
        sponsorships: o.sponsorships.map((x) => ({
          id: x.id, title: x.title, advertiser: x.advertiser_name, channel: x.channel_name ?? "whole network", price: dollars(x.amount_cents), billing: x.billing,
          starts: x.start_date, ends: x.end_date, on: x.is_active, paysAutomatically: x.auto_billed, invoicesSent: x.invoices_sent, lastMonthInvoiced: x.last_month_invoiced,
        })),
        campaigns: o.campaigns.map((x) => ({
          id: x.id, advertiser: x.advertiser_name, video: x.video_title, channel: x.channel_name ?? "all channels", ratePer1000Views: dollars(x.cpm_cents),
          budget: x.budget_cents ? dollars(x.budget_cents) : null, views: x.impressions_served, notBilledYet: dollars(x.unbilled_cents), on: x.is_active,
        })),
        invoices: o.invoices.slice(0, 50).map((x) => ({ advertiser: x.advertiser_name, for: x.description, amount: dollars(x.amount_cents), status: x.status, due: x.due_date, sent: x.sent_at, paid: x.paid_at })),
        waitingToSend: o.invoiceDrafts.map((x) => ({ id: x.id, advertiser: x.advertiser_name, for: x.title, month: x.month || undefined, amount: dollars(x.amount_cents), note: x.note })),
      };
    },
  },
  {
    name: "add_advertiser",
    description: "Add a business that has agreed to advertise, with the email its invoices go to. Check ad_sales_overview first so nobody is added twice.",
    writes: true,
    inputSchema: obj({ name: str("Business name"), email: str("Billing email"), contactName: str("Optional."), phone: str("Optional."), channel: CHAN }, ["name", "email"]),
    run: async (ctx, a) => {
      const email = need(a, "email").trim().toLowerCase();
      const name = need(a, "name").trim().toLowerCase();
      const same = (await overview(ctx, a)).advertisers.find((x) => String(x.email).toLowerCase() === email || String(x.name).toLowerCase() === name);
      if (same) throw new ToolError(`${same.name} (${same.email}) is already an advertiser: ${same.id}`);
      return ctx.api("POST", "/api/adsales/advertisers", { name: a.name, email, contactName: a.contactName, phone: a.phone, channelId: await channelId(a) });
    },
  },
  {
    name: "draft_sponsorship",
    description: "Save a flat-price sponsorship, optionally with the sponsor's own video to air in breaks. It is saved switched off for a person to turn on.",
    writes: true,
    inputSchema: obj(
      {
        advertiserId: str("From ad_sales_overview or add_advertiser"), title: str("What they sponsor, e.g. Good Morning Dreamers, presented by Acme"),
        priceDollars: { type: "number", description: "The agreed price" }, billing: { type: "string", enum: ["one_time", "monthly"] },
        startDate: str(DAY), endDate: str(`Optional. ${DAY}`), videoId: str("Optional. The sponsor's spot: a public library video."), channel: CHAN,
      },
      ["advertiserId", "title", "priceDollars", "billing", "startDate"]
    ),
    run: async (ctx, a) => ({
      ...(await ctx.api("POST", "/api/adsales/sponsorships", {
        advertiserId: a.advertiserId, title: a.title, amountCents: cents(a, "priceDollars"), billing: a.billing,
        startDate: a.startDate, endDate: a.endDate, videoId: a.videoId, channelId: await channelId(a), draft: true,
      })),
      note: WAITS,
    }),
  },
  {
    name: "draft_ad_campaign",
    description: "Save a pay-per-view campaign: the advertiser's video airs in ad breaks and is billed per 1,000 views. It is saved switched off for a person to turn on.",
    writes: true,
    inputSchema: obj(
      {
        advertiserId: str("From ad_sales_overview or add_advertiser"), videoId: str("The ad: a public library video"),
        ratePer1000Views: { type: "number", description: "Dollars per 1,000 views, as agreed" }, budgetDollars: { type: "number", description: "Optional. Stops at this much." },
        startDate: str(`Optional. ${DAY}`), endDate: str(`Optional. ${DAY}`), channel: CHAN,
      },
      ["advertiserId", "videoId", "ratePer1000Views"]
    ),
    run: async (ctx, a) => ({
      ...(await ctx.api("POST", "/api/adsales/campaigns", {
        advertiserId: a.advertiserId, videoId: a.videoId, cpmCents: cents(a, "ratePer1000Views"), budgetCents: a.budgetDollars === undefined ? undefined : cents(a, "budgetDollars"),
        startDate: a.startDate, endDate: a.endDate, channelId: await channelId(a), draft: true,
      })),
      note: WAITS,
    }),
  },
  {
    name: "draft_invoice",
    description: "Prepare an invoice for a sponsorship, or for a campaign's views so far. Nothing is emailed or charged: it waits in Admin, under Ads > Invoices, for a person to press Send.",
    writes: true,
    inputSchema: obj(
      {
        kind: { type: "string", enum: ["sponsorship", "campaign"] }, id: str("The sponsorship or campaign id, from ad_sales_overview"),
        month: str("Monthly sponsorships: YYYY-MM. Default this month."), note: str("Optional. A note for the person who sends it; the advertiser doesn't see it."),
      },
      ["kind", "id"]
    ),
    run: async (ctx, a) => {
      const d = (await ctx.api("POST", "/api/adsales/invoice-drafts", { kind: a.kind, refId: need(a, "id"), month: a.month, note: a.note })) as Row;
      return { draftId: d.draftId, amount: dollars(d.amountCents), note: "Waiting in Admin, under Ads > Invoices, for a person to send." };
    },
  },
];
