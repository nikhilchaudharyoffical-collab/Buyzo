# BuyDo — Deployment Guide

Is repo mein 3 hisse hain:
- `dropcart-store/` — React + Vite frontend (yeh Vercel pe jaayega)
- `api-server/` — Express backend (yeh Render pe jaayega)
- `lib/` — shared code jo dono use karte hain (db schema, API types)

## Step 1 — Database banao (Neon ya Supabase, dono free)

1. https://neon.tech (ya supabase.com) pe free account banao
2. Naya Postgres project/database banao
3. `DATABASE_URL` connection string copy kar lo (postgres://... se shuru hogi)

Phir apne computer pe (ya Vercel/Render ke build step se pehle) schema push karo:

```bash
cd lib/db
DATABASE_URL="tumhari-connection-string" pnpm push
```

Isse `products`, `orders`, `analytics`, aur `analytics_daily` tables ban jayengi.

## Step 2 — Backend deploy karo (Render.com, free tier)

1. https://render.com pe account banao, GitHub se ye repo connect karo
2. "New Web Service" → is repo ko select karo
3. `render.yaml` already configured hai (Render usse auto-detect kar lega) — ya manually:
   - Build command: `corepack enable && pnpm install --frozen-lockfile=false && pnpm --filter ./api-server run build`
   - Start command: `node api-server/dist/index.mjs`
4. Environment variables set karo (Render dashboard mein):
   - `DATABASE_URL` — Step 1 wali connection string
   - `ADMIN_USERNAME` — apna admin login username (jo bhi chaho)
   - `ADMIN_PASSWORD` — apna admin login password
   - `SESSION_SECRET` — koi bhi lamba random string (e.g. `openssl rand -hex 32` se generate kar sakte ho)
   - `NODE_ENV` — `production`
   - `FRONTEND_ORIGIN` — apna exact Vercel origin, jaise `https://your-store.vercel.app` (multiple origins comma-separated ho sakte hain)
5. Deploy hone do. Deploy hone ke baad tumhe ek URL milega jaisे `https://buyzo-api.onrender.com`

## Digital product storage (Supabase Storage)

Neon remains the app database. Digital product files use Supabase Storage separately:

1. Supabase mein project banao aur Storage mein `digital-products` naam ka **private** bucket banao.
2. Bucket ka maximum file size 50 MB set karo.
3. Render ke API service environment mein `SUPABASE_URL` aur `SUPABASE_SERVICE_ROLE_KEY` set karo. Service-role key sirf backend/Render par rakho—frontend ya chat mein kabhi nahi.
4. `SUPABASE_STORAGE_BUCKET` ko `digital-products` rakho, phir API redeploy karo.
5. Supabase API settings mein apne frontend origin ko allow karo agar admin upload par browser CORS error aaye.

Uploads short-lived signed URLs se hote hain. Downloads private bucket se tabhi short-lived signed URL lete hain jab order paid aur customer device se authorized ho. Supabase configure karne ke baad pehle se R2 par uploaded files ko Admin > Products mein dobara upload karna hoga.

E-book ke free preview ke liye Admin > Products mein digital product edit karke `Free book preview` section se JPG/PNG/WebP page images reading order mein upload karo, phir `Free pages to show` set karo. Sirf chune hue preview pages short-lived signed links se dikhte hain; poori e-book paid download ke baad hi milti hai. UPI payment exact whole-rupee product price se match hota hai; same amount 40 minutes ke liye reserve ho to checkout ₹1 kam amount use karta hai. UPI percentage discounts nahi lagte.

## Step 3 — Frontend deploy karo (Vercel)

1. `vercel.json` file mein `YOUR-BACKEND-URL.onrender.com` ko Step 2 wale actual Render URL se replace karo:

```json
"destination": "https://buyzo-api.onrender.com/api/:path*"
```

2. Vercel pe naya project banao, is repo ko import karo
3. Vercel Project Settings mein:
   - Framework Preset: Vite
   - Build Command: `pnpm --filter ./dropcart-store run build` (ya `vercel.json` se auto)
   - Output Directory: `dropcart-store/dist`
4. Deploy karo

`vercel.json` mein jo rewrite hai, wo `/api/*` calls ko automatically Render backend tak forward kar dega — isse admin login (jo cookies use karta hai) bhi sahi kaam karega, kyunki browser ko lagega sab kuch same domain pe hai.

## Step 4 — Test karo

- Store homepage khulni chahiye aur ek default product (PulseWatch Pro) dikhna chahiye
- `/admin` pe jaake apna `ADMIN_USERNAME`/`ADMIN_PASSWORD` se login karo — dashboard khulna chahiye

## Note — Clerk Authentication

Is code mein `@clerk/react` aur `@clerk/express` integrate hain, lekin **admin dashboard login Clerk pe depend nahi karta** — woh apna khud ka simple username/password + cookie session use karta hai (Step 2 ke env vars se). Agar Clerk (social login jaisa kuch) chahiye future mein, toh `CLERK_SECRET_KEY` aur `CLERK_PUBLISHABLE_KEY` env vars add karne honge — abhi ke liye optional hai aur inke bina bhi sab kaam karega.

## Local development

```bash
# Root se
pnpm install

# Backend chalane ke liye (alag terminal)
cd api-server
PORT=8080 DATABASE_URL="..." ADMIN_USERNAME=admin ADMIN_PASSWORD=admin SESSION_SECRET=dev pnpm run dev

# Frontend chalane ke liye (alag terminal)
cd dropcart-store
pnpm run dev
```

## Product colors and sizes

In Admin > Products, add or edit a product to configure colors (each with a swatch image URL) and sizes (one option per line). The color swatches and compact size buttons appear below the product gallery; selections are saved with the order and shown in order fulfillment and CSV exports. Stock is tracked as one product-wide quantity, not separately per color or size.


## Instagram automation

Admin panel mein **Instagram** tab hai. Ye `ig-bot/` (Python, instagrapi) se chalta hai. Setup: `ig-bot/README.md`. Render par `IG_BOT_URL` aur `IG_BOT_TOKEN` set karna zaruri hai.

## Meta Ads — Pixel + Conversions API (sirf Vercel domain ke saath bhi kaam karta hai)

Store me Meta Pixel, server-side Conversions API, product OG tags aur Privacy Policy / Terms pages already wire kiye hue hain. Bas niche ke env vars daalne hain.

**Browser events (Pixel):** `PageView` (page load), `ViewContent` (product load), `InitiateCheckout` (Buy Now / checkout open), `Purchase` (COD order confirm ya UPI paid hone par, har order ke liye ek hi baar).

**Server event (Conversions API):** `Purchase` tab jaata hai jab order actually paid mark hota hai (`markOrderPaid` — Paytm listener ya admin manual match). Browser aur server dono same `event_id` (`purchase-<orderId>`) use karte hain, isliye Meta duplicate count nahi karta. Phone/email/name SHA-256 hash hoke jaate hain; `_fbp`/`_fbc`, IP aur user-agent bhi bheje jaate hain.

### 1. Meta Events Manager me Pixel/Dataset banao
1. https://business.facebook.com/events_manager kholo → **Connect Data Sources** → **Web** → naya Pixel/Dataset banao (ya existing select karo).
2. Uska **Dataset/Pixel ID** copy karo.

### 2. Vercel (frontend) environment variables
Vercel Project → **Settings → Environment Variables** (Production + Preview dono):
- `VITE_META_PIXEL_ID` = Events Manager wala Pixel/Dataset ID
- `VITE_SUPPORT_EMAIL` = (optional) Privacy/Terms page par dikhne wala support email. Na daalo to `nikhilchaudharyoffical@gmail.com` use hota hai.

Save karke **Redeploy** karo — Vite env vars build time par bake hote hain, isliye redeploy zaruri hai. Pixel ID empty rahe to Pixel load nahi hoga (koi error nahi aayega).

### 3. Render (backend) environment variables
Render → `buyzo-api` service → **Environment**:
- `META_PIXEL_ID` = wahi Pixel/Dataset ID jo Vercel me daala
- `META_CAPI_ACCESS_TOKEN` = Events Manager → Settings → **Conversions API** → *Generate access token*
- `META_TEST_EVENT_CODE` = (optional, sirf testing ke liye) Events Manager → Test Events wala code
- `META_GRAPH_API_VERSION` = (optional, default `v23.0`)

`META_CAPI_ACCESS_TOKEN` ko kabhi repo/chat me commit mat karo — sirf Render env me rakho. Token/ID set karke backend redeploy karo. Orders table me `meta_tracking` column server start hote hi automatically add ho jata hai (`initializeStore`).

### 4. Domain verification (Vercel domain ke liye)
1. Meta Business Settings → **Brand Safety → Domains** → **Add** → apna exact Vercel URL ka host daalo, jaise `your-project.vercel.app`.
2. Verification method **Meta-tag (HTML)** choose karo. Meta jo tag dega usse `dropcart-store/index.html` me `facebook-domain-verification` wale comment ki jagah paste karo:
   ```html
   <meta name="facebook-domain-verification" content="META_WALA_CODE" />
   ```
3. Commit + push karke Vercel redeploy karo, phir Meta me **Verify Domain** dabao.
4. Vercel domain par DNS TXT method ki zarurat nahi — HTML meta tag method use karo. Agar Meta `*.vercel.app` ko verify karne se mana kare, to Pixel/CAPI phir bhi kaam karte rahenge; AEM ke liye tab koi apna domain add karna padega.

### 5. Events Manager me test karo
1. Events Manager → **Test Events** kholo, test code copy karke Render ke `META_TEST_EVENT_CODE` me daalo (temporary).
2. Site par ek test order place karo (UPI paid hone par `Purchase` aayega; COD order place karne par browser `Purchase` turant aayega aur admin manual paid mark karne par server `Purchase`).
3. Test Events me `PageView`, `ViewContent`, `InitiateCheckout`, `Purchase` dikhne chahiye — `Purchase` ke saamne **Browser** aur **Server** dono. Testing ke baad `META_TEST_EVENT_CODE` hata do aur backend redeploy karo.

### 6. Aggregated Event Measurement (AEM) + Ads
1. Events Manager → **Aggregated Event Measurement** → apna verified domain select karo → **Configure Web Events** → `Purchase` ko **top priority** do, phir `InitiateCheckout`, `ViewContent`, `PageView`.
2. Ads Manager me campaign objective **Sales** → Conversion location **Website** → Pixel/Dataset select karo → Conversion event **Purchase** → Website URL apna Vercel URL daalo.
3. Ads chalte hi Events Manager me Purchase events aane chahiye. Pehle 1–2 din test budget chhota rakho aur Event Match Quality check karo (phone + `_fbp`/`_fbc` + IP se matching aati hai).

Note: Checkout me email field hidden hai, isliye server-side matching mainly phone number, `_fbp`/`_fbc` cookies, IP aur user-agent par depend karti hai. Ye normal hai aur Meta matching ke liye kaafi hai.
