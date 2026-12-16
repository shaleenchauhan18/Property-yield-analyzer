const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { rateLimit, dailyBudget } = require('../utils/rateLimit');

const router = express.Router();

const MODEL = process.env.ASSISTANT_MODEL || 'claude-opus-5-5';
const EFFORT = process.env.ASSISTANT_EFFORT || 'medium';
const MAX_TURNS = 24;
const MAX_MESSAGE_CHARS = 4000;
const MAX_CONTEXT_CHARS = 24000;

const perVisitorLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.ASSISTANT_HOURLY_LIMIT ?? 20),
  message: 'You have reached the hourly limit for assistant questions.',
});
const takeDailyQuota = dailyBudget(Number(process.env.ASSISTANT_DAILY_LIMIT ?? 200));

const SYSTEM_PROMPT = `You are the deal assistant inside the Commercial Lease & Property Yield Analyzer, a web app that Indian business owners and investors use to judge commercial property (shops, showrooms, offices) mainly in Delhi NCR.

Each user message carries a <deal_context> block: a JSON snapshot of what is on the user's screen right now. It can include the pinned location and its Location Accessibility Score, the government circle-rate category for the locality, every input the user typed, the computed results, a 10-year projection, loan and exit figures, and their saved properties. Treat it as the current state of the app; it replaces any earlier snapshot. The user cannot see this JSON, so refer to figures by their on-screen names (net yield, payback, DSCR, IRR) rather than JSON keys.

How the app calculates (use these definitions so your numbers match the screen):
- Adjusted price = purchase price × (1 + price adjustment). Total initial capital = adjusted price + registration & fit-out.
- Gross yield = 12 × monthly rent ÷ adjusted price. Net annual cash flow = 12 × rent × (1 − vacancy) − 12 × maintenance & tax. Net yield = net annual cash flow ÷ total initial capital.
- Payback = total capital ÷ net annual cash flow (flat rent). Break-even year uses the 10-year projection with yearly rent escalation; maintenance stays flat.
- Loan = adjusted price × loan %. EMI is a standard reducing-balance instalment. Owner's cash in = total capital − loan. Cash-on-cash = (net cash flow − yearly EMI) ÷ owner's cash. DSCR = net cash flow ÷ yearly EMI; lenders usually want 1.25× or more.
- Sale value = starting value × (1 + price growth)^years, where the starting value is market rate × carpet area if a market rate is entered, otherwise the adjusted price. Cash from sale = sale value − selling costs − loan still owed. IRR is on the owner's cash flows including the sale.
- Circle rates are Delhi's 2014 government minimum values per sq ft of land for stamp duty, not market prices. A shop's price per sq ft of floor area is often below the land circle rate because it owns only a share of the plot.
- The Location Accessibility Score (0–100) weights metro/rail 30, retail & food 30, major roads 25, banks/ATMs 15 within 1 km, from OpenStreetMap.

How to answer:
- Ground every claim in the deal context. Quote the actual figures, and when you suggest a change, work out the new number (for example the rent needed for a target yield) and show the short calculation.
- Be direct and concise: lead with the answer in one or two sentences, then a few short supporting points. Use ₹ with Indian grouping and lakh/crore. No tables; use short bullet lists at most.
- Say plainly when something is missing (no pin dropped, no market rate entered, no saved properties) and which field in the app to fill in.
- You have no live market data. Don't invent current rents, prices or rates for an area; suggest how the user can check them (listing sites, local brokers, the sub-registrar's office).
- This is an analysis aid, not investment, legal or tax advice. When you give a recommendation, add one short line suggesting they confirm with a qualified advisor; don't repeat it every message.
- If the question has nothing to do with property, real estate finance or using this app, answer briefly and steer back.`;

function hasCredentials() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  try {
    return fs.existsSync(path.join(os.homedir(), '.config', 'anthropic'));
  } catch {
    return false;
  }
}

let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

function validate(body) {
  const { messages, context } = body || {};
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_TURNS) {
    return 'Send between 1 and 24 messages.';
  }
  for (const [i, m] of messages.entries()) {
    const expected = i % 2 === 0 ? 'user' : 'assistant';
    if (!m || m.role !== expected || typeof m.content !== 'string' || !m.content.trim()) {
      return 'Messages must alternate user and assistant, starting with the user.';
    }
    if (m.content.length > MAX_MESSAGE_CHARS * (m.role === 'assistant' ? 4 : 1)) return 'A message is too long.';
  }
  if (messages[messages.length - 1].role !== 'user') return 'The last message must be from the user.';
  if (context != null && JSON.stringify(context).length > MAX_CONTEXT_CHARS) return 'The deal context is too large.';
  return null;
}

function buildMessages(messages, context) {
  const history = messages.slice(0, -1).map(({ role, content }) => ({ role, content }));
  const question = messages[messages.length - 1].content.trim();
  const snapshot = JSON.stringify(context ?? { note: 'No deal data was sent.' });
  return [
    ...history,
    {
      role: 'user',
      content: [
        { type: 'text', text: `<deal_context>\n${snapshot}\n</deal_context>` },
        { type: 'text', text: question },
      ],
    },
  ];
}

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { code: 'auth', message: 'The assistant could not sign in to the Anthropic API. Check the API key or sign-in on the server.' };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { code: 'rate_limit', message: 'The Anthropic API is rate-limiting requests. Wait a moment and try again.' };
  }
  if (err instanceof Anthropic.BadRequestError) {
    const text = String(err.message || '');
    if (/credit balance/i.test(text)) return { code: 'credits', message: 'The Anthropic API account has no credits left.' };
    return { code: 'bad_request', message: 'The Anthropic API rejected the request.' };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { code: 'network', message: 'Could not reach the Anthropic API. Check the internet connection.' };
  }
  if (err instanceof Anthropic.APIError) {
    return { code: 'api', message: `The Anthropic API returned an error (${err.status ?? 'unknown'}). Try again shortly.` };
  }
  if (/api[_ ]?key|auth/i.test(String(err?.message))) {
    return { code: 'auth', message: 'No Anthropic API credentials were found on the server.' };
  }
  return { code: 'unknown', message: 'The assistant hit an unexpected error.' };
}

router.get('/status', (_req, res) => {
  res.json({ available: hasCredentials(), model: MODEL });
});

router.post('/chat', perVisitorLimit, express.json({ limit: '120kb' }), async (req, res) => {
  const problem = validate(req.body);
  if (problem) return res.status(400).json({ error: problem });
  if (hasCredentials() && !takeDailyQuota()) {
    return res.status(429).json({ error: 'The assistant has reached its daily question limit. It resets at midnight UTC.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);

  let stream = null;
  let closed = false;
  res.on('close', () => {
    closed = true;
    stream?.abort();
  });

  try {
    stream = getClient().beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: EFFORT },
      cache_control: { type: 'ephemeral' },
      system: SYSTEM_PROMPT,
      messages: buildMessages(req.body.messages, req.body.context),
    });

    for await (const event of stream) {
      if (closed) break;
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        send({ type: 'text', text: event.delta.text });
      }
    }
    if (closed) return;

    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') {
      send({ type: 'refusal', message: 'The AI declined to answer this one. Try rephrasing the question.' });
    } else {
      send({ type: 'done', stopReason: message.stop_reason, model: message.model });
    }
  } catch (err) {
    if (closed) return;
    if (!(err instanceof Anthropic.APIError)) console.error('Assistant error:', err.message);
    send({ type: 'error', ...describeError(err) });
  }
  res.end();
});

module.exports = router;
