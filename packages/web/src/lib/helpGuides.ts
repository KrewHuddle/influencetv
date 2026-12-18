/**
 * Help & setup guides shown at /studio/help. Plain words, short steps, one
 * button that takes people to the right screen. Keep each guide to the steps
 * someone actually clicks through; anything longer belongs in its own guide.
 */
export interface HelpGuide {
  id: string;
  title: string;
  /** One line: what this does for you. */
  summary: string;
  steps: string[];
  tip?: string;
  /** The screen to open. */
  link?: { href: string; label: string };
  /** Only shown to network admins. */
  admin?: boolean;
  keywords?: string;
}

export interface HelpSection {
  id: string;
  title: string;
  blurb: string;
  guides: HelpGuide[];
}

const CHANNELS = { href: "/studio/channels", label: "Open My Channels" };

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: "start",
    title: "Get started",
    blurb: "Do these first. Most channels are ready in under an hour.",
    guides: [
      {
        id: "setup-channel",
        title: "Set up your channel",
        summary: "Get your channel approved so viewers can find it.",
        steps: [
          "Go to My Channels and open your channel.",
          "Open the Setup tab. It shows a short checklist.",
          "Add a description and channel art (a logo and a wide banner).",
          "Choose your plan. Partner is free.",
          "Accept the Carriage Agreement and Content Standards.",
          "Upload at least one finished video.",
          "Press Submit for review. We email you when it's approved.",
        ],
        tip: "Only the channel owner can accept the agreement, choose the plan and submit.",
        link: CHANNELS,
        keywords: "new channel checklist approve review agreement plan art logo",
      },
      {
        id: "upload",
        title: "Upload a video",
        summary: "Add finished videos to your channel.",
        steps: [
          "Open Upload in the menu on the left.",
          "Pick the channel the video belongs to.",
          "Drag in your video file (MP4 or MOV). Large files are fine.",
          "Give it a clear title and description. Add a thumbnail if you have one.",
          "Press Upload and leave the page open until it reaches 100%.",
          "Wait for it to say Ready. Long videos can take an hour or more to process.",
        ],
        tip: "Upload finished, edited videos only, not raw camera files.",
        link: { href: "/studio/upload", label: "Open Upload" },
        keywords: "video file mp4 mov thumbnail processing youtube import",
      },
      {
        id: "shows",
        title: "Group videos into a show",
        summary: "Turn episodes into a show with seasons, a poster and a banner.",
        steps: [
          "Open your channel and go to the Shows tab.",
          "Create a show and give it a title, genre and description.",
          "Add a tall poster and a wide banner.",
          "Add your episodes, put them in order and press Save episodes.",
        ],
        link: CHANNELS,
        keywords: "series season episodes poster banner",
      },
      {
        id: "on-air",
        title: "Put videos on your live channel",
        summary: "Choose what plays on your 24/7 channel.",
        steps: [
          "Open your channel. You'll see either a Schedule tab or a Playlist tab.",
          "Playlist: add videos in the order you want. They play on a loop, with short breaks between them.",
          "Schedule: use Fill a block of time. Pick your videos and the days, and turn on ad breaks if you want them.",
          "Check the next few hours to be sure there are no empty spots.",
        ],
        tip: "Only videos that say Ready can go on air.",
        link: CHANNELS,
        keywords: "schedule playlist programming 24/7 linear auto-fill ad breaks",
      },
      {
        id: "go-live",
        title: "Go live",
        summary: "Stream live from your browser or from streaming software.",
        steps: [
          "Open your channel and go to the Schedule tab.",
          "Press Go live. Allow your camera and microphone.",
          "Check your picture and sound, then start.",
          "Using OBS or other software instead? In the Go live panel, press Create stream key (once), then copy the server and key into your software.",
          "Press Stop when you're done. Your channel goes back to its normal programming.",
        ],
        tip: "Never share your stream key. Anyone with it can broadcast on your channel.",
        link: CHANNELS,
        keywords: "live stream webcam obs stream key broadcast",
      },
      {
        id: "team",
        title: "Add your team",
        summary: "Let others help run your channel.",
        steps: [
          "Open your channel and go to the Team tab.",
          "Enter their email and choose what they can do.",
          "They get an email invite and sign in with that email.",
        ],
        link: CHANNELS,
        keywords: "team members invite manager editor access",
      },
    ],
  },
  {
    id: "money",
    title: "Make money",
    blurb: "Set up payouts first. Then turn on the ways you want to earn.",
    guides: [
      {
        id: "payouts",
        title: "Set up payouts",
        summary: "Connect your bank so you get paid. Do this before anything else in this section.",
        steps: [
          "Open your channel and go to the Plan & payouts tab.",
          "Press the button to set up payouts. You'll go to Stripe, our payment partner.",
          "Enter your business details and bank account on Stripe's page.",
          "Come back. It can take a few minutes for Stripe to finish checking.",
        ],
        tip: "You type your bank details on Stripe's own page. Influence TV never sees them.",
        link: CHANNELS,
        keywords: "stripe bank payout get paid earnings connect",
      },
      {
        id: "ads",
        title: "Earn from ads",
        summary: "Ads play in the breaks on your channel, and you get a share.",
        steps: [
          "Set up payouts first.",
          "Turn on ad breaks when you fill your schedule, or keep breaks on in your playlist.",
          "See what you've earned in the Plan & payouts tab.",
          "Have a local business that wants to advertise? Use the Ads tab to add them as a sponsor.",
        ],
        link: CHANNELS,
        keywords: "ads ad breaks revenue sponsor commercial cpm",
      },
      {
        id: "giving",
        title: "Take donations (Give button)",
        summary: "Let viewers give to your church or ministry while they watch.",
        steps: [
          "Set up payouts first.",
          "Open your channel and go to the Giving tab.",
          "Turn on giving and write a short thank-you message.",
          "A Give button and a QR code now show on your live channel and on TVs.",
        ],
        tip: "Influence TV keeps 3%. Givers get an email receipt.",
        link: CHANNELS,
        keywords: "donations tithes offering church give receipt",
      },
      {
        id: "sell",
        title: "Sell products (Haggle TV)",
        summary: "Sell your own products, or other companies' products for a commission.",
        steps: [
          "Go to influencetvnetwork.com/sell and apply to sell. We approve sellers.",
          "Connect payouts when asked.",
          "Add your products with a photo, price and stock.",
          "Selling someone else's product? Add it as an affiliate product and paste your affiliate link.",
          "Attach products to your videos so viewers can scan to buy while they watch.",
        ],
        link: { href: "/sell", label: "Open Sell on Haggle TV" },
        keywords: "shop store products affiliate commission haggle sell",
      },
      {
        id: "live-sell",
        title: "Sell live on Facebook and YouTube too",
        summary: "Your live show goes to Facebook and YouTube with a scan-to-buy QR code.",
        steps: [
          "Open your channel and go to the Go Live & Sell tab.",
          "Press Add a place and choose Facebook Page or YouTube.",
          "Copy the stream key from Facebook Live Producer or YouTube Studio and paste it in. Press Save.",
          "Go live like normal. Your show starts on Facebook and YouTube by itself.",
          "Tap a product to put it on screen. Press Copy buy link and post it in the Facebook comments.",
        ],
        tip: "TikTok doesn't allow QR codes or outside links, so TikTok never gets one.",
        link: CHANNELS,
        keywords: "facebook youtube restream simulcast multistream qr code live shopping",
      },
      {
        id: "auctions",
        title: "Run a live auction",
        summary: "Auction items during your live show, like Whatnot.",
        steps: [
          "Open Live Shop in the menu on the left.",
          "Add items to the queue with a starting bid, a bid step and a timer.",
          "Go live, then press Start on an item.",
          "Viewers bid from your live page. Bids in the last seconds add time.",
          "When the timer ends, the winner's saved card is charged and an order is created.",
        ],
        tip: "Bidders need a saved card, so there are no fake bids.",
        link: { href: "/studio/shop/live", label: "Open Live Shop" },
        keywords: "auction bid whatnot live shop haggle",
      },
      {
        id: "orders",
        title: "Ship orders and give refunds",
        summary: "Handle what people bought.",
        steps: [
          "Open your shop orders (button below).",
          "Ship the item, then mark the order Delivered.",
          "Need to refund? Choose Refund on the order and enter how much (all or part).",
        ],
        link: { href: "/studio/shop/orders", label: "Open Orders" },
        keywords: "orders shipping delivered refund cancel",
      },
      {
        id: "earnings",
        title: "See what you've earned",
        summary: "One place for ads, sales, gifts and payouts.",
        steps: [
          "Open Earnings in the menu on the left for your totals and history.",
          "Ad money for each channel is in that channel's Plan & payouts tab.",
          "Gifts are in the Giving tab.",
        ],
        link: { href: "/studio/earnings", label: "Open Earnings" },
        keywords: "money revenue payout history report",
      },
    ],
  },
  {
    id: "admin",
    title: "Network admin",
    blurb: "For the Influence TV team.",
    guides: [
      {
        id: "admin-ad-review",
        title: "Approve advertisers' commercials",
        summary: "Businesses pay for ads themselves. Nothing airs until you approve it.",
        steps: [
          "Open Ad Review in the admin menu.",
          "Watch each commercial in the Pending list.",
          "Fits the Content Standards? Press Approve. It starts running right away.",
          "Doesn't fit? Press Reject & refund and write why. They get a full refund and your note.",
        ],
        link: { href: "/admin/ad-review", label: "Open Ad Review" },
        admin: true,
        keywords: "advertiser commercial approve reject refund self-serve",
      },
      {
        id: "admin-ad-sales",
        title: "Add a commercial you sold or gave free",
        summary: "Run an ad for a sponsor you signed yourself.",
        steps: [
          "Upload the commercial (Upload in the Studio). Wait until it's Ready.",
          "Open Ad Sales in the admin menu and add the advertiser.",
          "Create a campaign: pick the commercial, the rate per 1,000 views and, if you want, one channel.",
          "Free ad? Set the lowest rate and never send them an invoice. Invoices only go out when you send them.",
        ],
        link: { href: "/admin/ads", label: "Open Ad Sales" },
        admin: true,
        keywords: "sponsor campaign invoice free ad aldi",
      },
      {
        id: "admin-channels",
        title: "Approve new channels",
        summary: "Check channels that signed up to be on the network.",
        steps: [
          "Open Submissions in the admin menu.",
          "Look at the channel and a few of its videos.",
          "Approve it, or send it back with a note on what to fix.",
        ],
        link: { href: "/admin/submissions", label: "Open Submissions" },
        admin: true,
        keywords: "submissions approve channel review onboarding",
      },
      {
        id: "admin-sellers",
        title: "Approve sellers",
        summary: "Decide who can sell on Haggle TV.",
        steps: [
          "Open Sellers in the admin menu.",
          "Check each application, then Approve or Reject.",
          "Suspend a seller any time if there's a problem.",
        ],
        link: { href: "/admin/sellers", label: "Open Sellers" },
        admin: true,
        keywords: "sellers haggle approve suspend",
      },
      {
        id: "admin-stuck",
        title: "A video is stuck processing",
        summary: "What to do when an upload says Processing for hours.",
        steps: [
          "Long videos can take 1 to 3 hours. Wait at least that long.",
          "Still stuck? Restart video processing. Ask your developer, or run Deploy Streaming with \"restart video processing\" turned on.",
          "The stuck video starts over, and the ones waiting behind it carry on.",
        ],
        admin: true,
        keywords: "processing stuck upload transcode slow",
      },
    ],
  },
];

