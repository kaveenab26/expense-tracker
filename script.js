const balanceEl       = document.getElementById('balance');
const incomeDisplay   = document.getElementById('income');
const expenseDisplay  = document.getElementById('expense');
const descInput       = document.getElementById('description');
const amountInput     = document.getElementById('amount');
const typeSelect      = document.getElementById('type');
const addBtn          = document.getElementById('add-btn');
const clearBtn        = document.getElementById('clear-btn');
const transactionList = document.getElementById('transaction-list');
const currencySelect  = document.getElementById('currency-select'); // display currency (topbar)
const txCurrencySelect = document.getElementById('tx-currency');    // currency for the transaction being added
const themeToggle      = document.getElementById('theme-toggle');
const ratesNote         = document.getElementById('rates-note');

// Currencies the app knows how to label. Rates for all of these
// come back in a single API response, keyed by ISO code.
const CURRENCIES = {
    LKR: { symbol: 'LKR', name: 'Sri Lankan Rupee' },
    USD: { symbol: '$',   name: 'US Dollar' },
    EUR: { symbol: '€',   name: 'Euro' },
    GBP: { symbol: '£',   name: 'British Pound' },
    INR: { symbol: '₹',   name: 'Indian Rupee' },
    JPY: { symbol: '¥',   name: 'Japanese Yen' },
    AUD: { symbol: 'A$',  name: 'Australian Dollar' },
    CAD: { symbol: 'C$',  name: 'Canadian Dollar' },
};

let currentCurrency = localStorage.getItem('currency') || 'LKR';
let rates = null;        // { LKR: 1, USD: 0.0033, ... } — units of each currency per 1 unit of currentCurrency
let ratesFetchedAt = null;
let ratesStatus = 'loading'; // 'loading' | 'ok' | 'stale' | 'error'

// Populate both currency dropdowns from the CURRENCIES map
[currencySelect, txCurrencySelect].forEach(select => {
    Object.entries(CURRENCIES).forEach(([code, info]) => {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = select === currencySelect ? `${code} — ${info.name}` : code;
        select.appendChild(opt);
    });
});
currencySelect.value = currentCurrency;
txCurrencySelect.value = currentCurrency;

function formatMoney(amount, code = currentCurrency) {
    const { symbol } = CURRENCIES[code];
    const decimals = code === 'JPY' ? 0 : 2;
    return symbol + ' ' + amount.toLocaleString(undefined, {
        maximumFractionDigits: decimals,
        minimumFractionDigits: 0,
    });
}

// --- Live exchange rates -------------------------------------------------
// Uses open.er-api.com: free, no API key, CORS-enabled, updated daily.
// Rates are cached per base currency in localStorage for an hour so we
// don't hit the network on every keystroke/render.
//
// Source: fawazahmed0/currency-api, served as static JSON off jsDelivr's
// CDN (which always sends proper CORS headers — no server-side CORS
// config to break) with a documented Cloudflare Pages fallback host.
// Rate keys in the response are lowercase ISO codes.

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return res.json();
}

async function fetchRates(base) {
    const cacheKey  = 'rates_' + base;
    const cached    = JSON.parse(localStorage.getItem(cacheKey) || 'null');
    const oneHour   = 60 * 60 * 1000;
    const baseLower = base.toLowerCase();

    if (cached && Date.now() - cached.fetchedAt < oneHour) {
        return { rates: cached.rates, fetchedAt: cached.fetchedAt, stale: false };
    }

    const primaryUrl  = `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${baseLower}.json`;
    const fallbackUrl = `https://latest.currency-api.pages.dev/v1/currencies/${baseLower}.json`;

    try {
        let data;
        try {
            data = await fetchJson(primaryUrl);
        } catch (primaryErr) {
            console.warn('Primary rates source failed, trying fallback host:', primaryErr);
            data = await fetchJson(fallbackUrl);
        }

        const currencyRates = data[baseLower];
        if (!currencyRates) throw new Error(`No rates found for base "${base}" in response`);

        const fetchedAt = Date.now();
        localStorage.setItem(cacheKey, JSON.stringify({ rates: currencyRates, fetchedAt }));
        return { rates: currencyRates, fetchedAt, stale: false };
    } catch (err) {
        console.error('Exchange rate fetch failed:', err);
        if (cached) return { rates: cached.rates, fetchedAt: cached.fetchedAt, stale: true };
        throw err;
    }
}

// Converts an amount that was entered in `fromCode` into the currently
// selected display currency, using the fetched rates (base = currentCurrency).
function convert(amount, fromCode) {
    if (!rates || fromCode === currentCurrency) return amount;
    const rate = rates[fromCode.toLowerCase()];
    if (!rate) return amount; // unknown code — show as-is rather than crash
    return amount / rate;
}

function renderRatesNote() {
    ratesNote.classList.toggle('error', ratesStatus === 'error');
    if (ratesStatus === 'loading') {
        ratesNote.textContent = 'Fetching live exchange rates...';
    } else if (ratesStatus === 'error') {
        ratesNote.textContent = 'Live rates unavailable — showing amounts unconverted. (See browser console for details.)';
    } else if (ratesStatus === 'stale') {
        ratesNote.textContent = 'Showing cached rates (offline) from ' + new Date(ratesFetchedAt).toLocaleString();
    } else {
        ratesNote.textContent = 'Live rates as of ' + new Date(ratesFetchedAt).toLocaleString();
    }
}

async function refreshRates(convertStored = false) {
    ratesStatus = 'loading';
    renderRatesNote();
    try {
        const result = await fetchRates(currentCurrency);
        rates = result.rates;
        ratesFetchedAt = result.fetchedAt;
        ratesStatus = result.stale ? 'stale' : 'ok';

        // When the user actively picks a new display currency, rewrite
        // every stored transaction into that currency and persist it —
        // not just a display-time conversion.
        if (convertStored) {
            transactions.forEach(t => {
                if (t.currency !== currentCurrency) {
                    const converted = convert(t.amount, t.currency);
                    const rounded   = currentCurrency === 'JPY'
                        ? Math.round(converted)
                        : Math.round(converted * 100) / 100;
                    t.amount   = rounded;
                    t.currency = currentCurrency;
                }
            });
            save();
        }
    } catch {
        rates = null;
        ratesStatus = 'error';
    }
    renderRatesNote();
    render();
    updateBalance();
}

currencySelect.addEventListener('change', () => {
    currentCurrency = currencySelect.value;
    localStorage.setItem('currency', currentCurrency);
    txCurrencySelect.value = currentCurrency; // keep the "Add Transaction" currency in sync
    refreshRates(true);
});

// --- Transactions ---------------------------------------------------------

let transactions = JSON.parse(localStorage.getItem('transactions')) || [];

// Migrate legacy entries (added before id/date/currency were tracked)
let migrated = false;
transactions.forEach(t => {
    if (!t.id) { t.id = Date.now() + Math.random().toString(16).slice(2); migrated = true; }
    if (!t.date) { t.date = Date.now(); migrated = true; }
    if (!t.currency) { t.currency = currentCurrency; migrated = true; }
});
if (migrated) save();

function save() {
    localStorage.setItem('transactions', JSON.stringify(transactions));
}

function updateBalance() {
    let income = 0, expense = 0;
    transactions.forEach(t => {
        const converted = convert(t.amount, t.currency);
        if (t.type === 'income') income += converted;
        else expense += converted;
    });
    const total = income - expense;

    balanceEl.textContent = formatMoney(total);
    balanceEl.className   = total > 0 ? 'positive' : total < 0 ? 'negative' : '';
    incomeDisplay.textContent  = formatMoney(income);
    expenseDisplay.textContent = formatMoney(expense);
}

function formatDateTime(ts) {
    return new Date(ts).toLocaleString(undefined, {
        month: 'short', day: 'numeric', year: 'numeric',
        hour: 'numeric', minute: '2-digit'
    });
}

function monthKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

function monthLabel(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function buildTransactionItem(t) {
    const li = document.createElement('li');
    li.className = t.type === 'income' ? 'income-item' : 'expense-item';

    const info = document.createElement('div');
    info.className = 'tx-info';

    const desc = document.createElement('span');
    desc.className   = 'tx-desc';
    desc.textContent = t.description;

    const metaRow = document.createElement('span');
    metaRow.className = 'tx-meta-row';

    const type = document.createElement('span');
    type.className   = 'tx-type';
    type.textContent = t.type;

    const date = document.createElement('span');
    date.className   = 'tx-date';
    date.textContent = formatDateTime(t.date);

    metaRow.append(type, document.createTextNode(' · '), date);

    // If the transaction was entered in a different currency than the
    // current display currency, show the original amount too.
    if (t.currency !== currentCurrency) {
        const original = document.createElement('span');
        original.className = 'tx-original';
        original.textContent = ' · entered as ' + formatMoney(t.amount, t.currency);
        metaRow.appendChild(original);
    }

    info.append(desc, metaRow);

    const meta = document.createElement('div');
    meta.className = 'tx-meta';

    const amount = document.createElement('span');
    amount.className   = 'tx-amount ' + t.type;
    amount.textContent = (t.type === 'income' ? '+' : '−') + ' ' + formatMoney(convert(t.amount, t.currency));

    const del = document.createElement('button');
    del.className   = 'delete-btn';
    del.textContent = '✕';
    del.title       = 'Delete';
    del.addEventListener('click', () => {
        transactions = transactions.filter(x => x.id !== t.id);
        save();
        render();
        updateBalance();
    });

    meta.append(amount, del);
    li.append(info, meta);
    return li;
}

function render() {
    transactionList.innerHTML = '';
    if (!transactions.length) return;

    const sorted = [...transactions].sort((a, b) => b.date - a.date);

    const groups = new Map();
    sorted.forEach(t => {
        const key = monthKey(t.date);
        if (!groups.has(key)) {
            groups.set(key, { label: monthLabel(t.date), items: [], income: 0, expense: 0 });
        }
        const g = groups.get(key);
        g.items.push(t);
        const converted = convert(t.amount, t.currency);
        if (t.type === 'income') g.income += converted; else g.expense += converted;
    });

    groups.forEach(group => {
        const section = document.createElement('div');
        section.className = 'month-group';

        const header = document.createElement('div');
        header.className = 'month-header';

        const label = document.createElement('span');
        label.className = 'month-label';
        label.textContent = group.label;

        const net = group.income - group.expense;
        const netEl = document.createElement('span');
        netEl.className = 'month-net ' + (net > 0 ? 'positive' : net < 0 ? 'negative' : '');
        netEl.textContent = (net > 0 ? '+' : net < 0 ? '−' : '') + ' ' + formatMoney(Math.abs(net));

        header.append(label, netEl);

        const ul = document.createElement('ul');
        ul.className = 'month-list';
        group.items.forEach(t => ul.appendChild(buildTransactionItem(t)));

        section.append(header, ul);
        transactionList.appendChild(section);
    });
}

addBtn.addEventListener('click', () => {
    const description = descInput.value.trim();
    const amount      = parseFloat(amountInput.value);
    const type        = typeSelect.value;
    const currency    = txCurrencySelect.value;

    if (!description || isNaN(amount) || amount <= 0) {
        alert('Please enter a valid description and a positive amount.');
        return;
    }

    transactions.push({
        id: Date.now() + Math.random().toString(16).slice(2),
        description,
        amount,
        type,
        currency,
        date: Date.now()
    });
    save();
    render();
    updateBalance();

    descInput.value  = '';
    amountInput.value = '';
    descInput.focus();
});

[descInput, amountInput].forEach(el =>
    el.addEventListener('keydown', e => { if (e.key === 'Enter') addBtn.click(); })
);

clearBtn.addEventListener('click', () => {
    if (!transactions.length) return;
    if (!confirm('Clear all transactions? This cannot be undone.')) return;
    transactions = [];
    localStorage.removeItem('transactions');
    render();
    updateBalance();
});

themeToggle.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    const next    = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
});

render();
updateBalance();
refreshRates();