export interface RateCard {
  sponsorships: {
    id: "show" | "channel" | "network";
    name: string;
    monthlyCents: number;
    needsChannel: boolean;
    needsShow: boolean;
    features: string[];
  }[];
  views: { cpmCents: number; minCents: number; maxImpressions: number };
  channelPlans: {
    id: "partner" | "pro" | "plus";
    name: string;
    monthlyCents: number;
    adSharePercent: number;
    features: string[];
  }[];
  whitelabel: {
    embed: { name: string; monthlyCents: number; setupCents: number; features: string[] };
    apps: { name: string; monthlyCents: number; setupCents: number; features: string[] };
    networkAdCutPercent: number;
  };
  channels: { id: string; name: string; slug: string }[];
}

export const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
