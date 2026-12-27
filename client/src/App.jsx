import { useEffect, useRef, useState } from 'react';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const QUICK_PROMPTS = [
  'Find spicy veg dishes under Rs 400',
  'Show Jain-friendly options near me',
  "I'm allergic to soy — check R001 menu",
  'Order something nice',
];
const ACTIVE_ORDER_STATUSES = new Set(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']);

async function apiFetch(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Request failed (${res.status})`);
  }
  return data;
}

function renderMessageText(text) {
  if (!text) return null;
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={idx}>{part.slice(2, -2)}</strong>
    ) : (
      part
    )
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('tg_token') || '');
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [authError, setAuthError] = useState('');

  // Auth form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState([]);
  const [budget, setBudget] = useState(1000);

  // Workspace state
  const [messages, setMessages] = useState([]);
  const [sessionAllergens, setSessionAllergens] = useState([]);
  const [liveTrace, setLiveTrace] = useState([]);
  const [preview, setPreview] = useState(null);
  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mobileTab, setMobileTab] = useState('chat');
  const [showProfile, setShowProfile] = useState(false);

  const chatEndRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTrace]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    loadWorkspace(token);
  }, [token]);

  useEffect(() => {
    if (!token || !orders.some((o) => ACTIVE_ORDER_STATUSES.has(o.status))) {
      return;
    }
    const id = setInterval(() => {
      refreshCommerce().catch(() => {});
    }, 25000);
    return () => clearInterval(id);
  }, [token, orders]);

  async function loadWorkspace(activeToken) {
    try {
      const [profile, session, cartData, orderData] = await Promise.all([
        apiFetch('/api/profile', { token: activeToken }),
        apiFetch('/api/chat/session', { token: activeToken }),
        apiFetch('/api/cart', { token: activeToken }),
        apiFetch('/api/orders', { token: activeToken }),
      ]);
      setUser(profile);
      setCity(profile.city);
      setDiet(profile.diet);
      setAllergens(profile.allergens || []);
      setBudget(profile.budget);
      setMessages(session.messages || []);
      setSessionAllergens(session.sessionAllergens || []);
      setPreview(session.latestPreview || null);
      setCart(cartData);
      setOrders(orderData.orders || []);
      setError('');
    } catch (err) {
      localStorage.removeItem('tg_token');
      setToken('');
      setAuthError(err.message);
    }
  }

  async function refreshCommerce() {
    if (!token) return;
    const [cartData, orderData] = await Promise.all([
      apiFetch('/api/cart', { token }),
      apiFetch('/api/orders', { token }),
    ]);
    setCart(cartData);
    setOrders(orderData.orders || []);
  }

  function saveToken(newToken) {
    localStorage.setItem('tg_token', newToken);
    setToken(newToken);
  }

  function logout() {
    localStorage.removeItem('tg_token');
    setToken('');
    setUser(null);
    setMessages([]);
    setPreview(null);
    setCart(null);
    setOrders([]);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError('');
    try {
      const path = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body =
        authMode === 'login'
          ? { email, password }
          : { email, password, city, diet, allergens, budget: Number(budget) };
      const data = await apiFetch(path, { method: 'POST', body });
      saveToken(data.token);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  async function handleTryDemo() {
    setAuthError('');
    try {
      const data = await apiFetch('/api/eval/token', {
        method: 'POST',
        body: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 },
      });
      saveToken(data.token);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    setError('');
    try {
      const updated = await apiFetch('/api/profile', {
        method: 'PUT',
        token,
        body: { city, diet, allergens, budget: Number(budget) },
      });
      setUser(updated);
      setShowProfile(false);
      await refreshCommerce();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    setInput('');
    setError('');
    setBusy(true);
    setMessages((prev) => [...prev, { role: 'user', text, toolCalls: [] }]);
    setLiveTrace([]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: text, stream: true }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || 'Chat request failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event: '));
          const dataLine = lines.find((l) => l.startsWith('data: '));
          if (!eventLine || !dataLine) continue;

          const event = eventLine.slice(7).trim();
          const payload = JSON.parse(dataLine.slice(6));

          if (event === 'tool_call') {
            setLiveTrace((prev) => [
              ...prev,
              { name: payload.name, args: payload.args, pending: true },
            ]);
          } else if (event === 'tool_result') {
            setLiveTrace((prev) =>
              prev.map((item, idx) =>
                idx === prev.length - 1
                  ? { ...item, pending: false, ok: payload.ok, summary: payload.summary }
                  : item
              )
            );
          } else if (event === 'preview') {
            setPreview(payload);
          } else if (event === 'order') {
            setPreview(null);
          } else if (event === 'done') {
            setMessages((prev) => [
              ...prev,
              { role: 'assistant', text: payload.reply, toolCalls: payload.toolCalls || [] },
            ]);
            setSessionAllergens(payload.sessionAllergens || []);
            setPreview(payload.preview || null);
            setLiveTrace([]);
          } else if (event === 'error') {
            throw new Error(payload.message || 'Genie ran into an error.');
          }
        }
      }
      await refreshCommerce();
    } catch (err) {
      setError(err.message);
      setLiveTrace([]);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmOrder() {
    if (!preview?.confirmation_id || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/chat/confirm', {
        method: 'POST',
        token,
        body: { confirmation_id: preview.confirmation_id },
      });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply, toolCalls: [] }]);
      setPreview(res.preview || null);
      await refreshCommerce();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateCartItem(dishId, quantity) {
    try {
      const updated = await apiFetch('/api/cart/items', {
        method: 'POST',
        token,
        body: { dish_id: dishId, quantity },
      });
      setCart(updated);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleClearCart() {
    try {
      const updated = await apiFetch('/api/cart', { method: 'DELETE', token });
      setCart(updated);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handlePreviewOrder() {
    if (!cart?.items?.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await apiFetch('/api/orders/preview', { method: 'POST', token, body: {} });
      setPreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelOrder(orderId) {
    try {
      await apiFetch(`/api/orders/${orderId}/cancel`, { method: 'POST', token });
      await refreshCommerce();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResetChat() {
    if (busy) return;
    setError('');
    try {
      const session = await apiFetch('/api/chat/reset', { method: 'POST', token });
      setMessages(session.messages || []);
      setSessionAllergens(session.sessionAllergens || []);
      setPreview(session.latestPreview || null);
      setLiveTrace([]);
      await refreshCommerce();
    } catch (err) {
      setError(err.message);
    }
  }

  function toggleAllergen(item) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  if (!token || !user) {
    return (
      <div>
        <header className="topbar">
          <div className="brand">
            <span className="brand-badge">G</span>
            <span>Twiggy Genie</span>
          </div>
          <button className="btn btn-primary" onClick={handleTryDemo}>
            Try demo
          </button>
        </header>

        <div className="auth-wrap">
          <div className="card">
            <div className="row-between" style={{ marginBottom: 14 }}>
              <h2 style={{ margin: 0 }}>{authMode === 'login' ? 'Sign in' : 'Create account'}</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setAuthMode(authMode === 'login' ? 'signup' : 'login');
                  setAuthError('');
                }}
              >
                {authMode === 'login' ? 'Need an account?' : 'Have an account?'}
              </button>
            </div>

            {authError && <div className="error-banner">{authError}</div>}

            <form onSubmit={handleAuthSubmit}>
              <div className="field">
                <label>Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                />
              </div>

              {authMode === 'signup' && (
                <>
                  <div className="grid-2">
                    <div className="field">
                      <label>City</label>
                      <select value={city} onChange={(e) => setCity(e.target.value)}>
                        {CITIES.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Diet</label>
                      <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                        {DIETS.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label>Budget (Rs)</label>
                    <input
                      type="number"
                      min={0}
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Allergens</label>
                    <div className="chip-group">
                      {ALLERGENS.map((a) => (
                        <button
                          key={a}
                          type="button"
                          className={`chip ${allergens.includes(a) ? 'active' : ''}`}
                          onClick={() => toggleAllergen(a)}
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                {authMode === 'login' ? 'Sign in' : 'Sign up'}
              </button>
            </form>

            <div style={{ textAlign: 'center', marginTop: 14 }}>
              <button type="button" className="btn" style={{ width: '100%' }} onClick={handleTryDemo}>
                Try demo (instant Bengaluru Veg + Peanut-free user)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <span className="brand-badge">G</span>
          <span>Twiggy Genie</span>
          <span className="pill">{user.city}</span>
          <span className="pill green">{user.diet}</span>
          {[...(user.allergens || []), ...sessionAllergens].map((a) => (
            <span key={a} className="pill red">
              no {a}
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" onClick={() => setShowProfile((s) => !s)}>
            Profile
          </button>
          <button className="btn btn-sm" onClick={logout}>
            Logout
          </button>
        </div>
      </header>

      <div className="tabs">
        <button
          className={`btn btn-sm ${mobileTab === 'chat' ? 'btn-primary' : ''}`}
          onClick={() => setMobileTab('chat')}
        >
          Chat
        </button>
        <button
          className={`btn btn-sm ${mobileTab === 'cart' ? 'btn-primary' : ''}`}
          onClick={() => setMobileTab('cart')}
        >
          Cart & Orders ({cart?.items?.length || 0})
        </button>
      </div>

      <main className="workspace">
        <section className={`card chat-card ${mobileTab !== 'chat' ? 'mobile-hidden' : ''}`}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong>Genie Chat</strong>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={handleResetChat}
              >
                New chat
              </button>
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Delivering to: {user.address?.text}
            </span>
          </div>

          {error && <div className="error-banner">{error}</div>}

          <div className="chat-messages">
            {messages.length === 0 && (
              <div className="msg assistant">
                <div>
                  Hi! Ask me to find safe dishes in {user.city}, build a cart, or preview an order.
                </div>
                <div className="chip-group" style={{ marginTop: 8 }}>
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => setInput(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={idx} className={`msg ${m.role}`}>
                <div>{m.role === 'assistant' ? renderMessageText(m.text) : m.text}</div>
                {m.toolCalls?.length > 0 && (
                  <div className="trace-list">
                    {m.toolCalls.map((tc, i) => (
                      <div key={i} className="trace-item">
                        <code>{tc.name}</code>({JSON.stringify(tc.args || {})}) →{' '}
                        {tc.summary || (tc.ok ? 'ok' : 'error')}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {liveTrace.length > 0 && (
              <div className="msg assistant">
                <div>Working on your request...</div>
                <div className="trace-list">
                  {liveTrace.map((tc, i) => (
                    <div key={i} className="trace-item">
                      <code>{tc.name}</code>({JSON.stringify(tc.args || {})}) →{' '}
                      {tc.pending ? 'running...' : tc.summary || 'done'}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form className="chat-form" onSubmit={handleSend}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Genie what you'd like to order..."
              disabled={busy}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !input.trim()}>
              {busy ? '...' : 'Send'}
            </button>
          </form>
        </section>

        <aside className={`side-stack ${mobileTab !== 'cart' ? 'mobile-hidden' : ''}`}>
          {showProfile && (
            <form className="card" onSubmit={handleProfileSave}>
              <h3 style={{ marginTop: 0 }}>Profile Preferences</h3>
              <div className="grid-2">
                <div className="field">
                  <label>City</label>
                  <select value={city} onChange={(e) => setCity(e.target.value)}>
                    {CITIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Diet</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                    {DIETS.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Budget (Rs)</label>
                <input
                  type="number"
                  min={0}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Profile Allergens</label>
                <div className="chip-group">
                  {ALLERGENS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      className={`chip ${allergens.includes(a) ? 'active' : ''}`}
                      onClick={() => toggleAllergen(a)}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm">
                Save profile
              </button>
            </form>
          )}

          {preview && (
            <div className="card preview-card">
              <div className="row-between">
                <strong>Order Preview</strong>
                <span className="pill">{preview.confirmation_id}</span>
              </div>
              <div style={{ fontSize: '0.88rem', margin: '6px 0' }}>
                {preview.restaurant?.name} • ETA {preview.eta_minutes} mins
              </div>
              {preview.items?.map((item) => (
                <div key={item.dish_id} className="row-between" style={{ fontSize: '0.88rem' }}>
                  <span>
                    {item.quantity}x {item.name}
                  </span>
                  <span>Rs {item.line_total}</span>
                </div>
              ))}
              {preview.warnings?.map((w, i) => (
                <div key={i} className="pill red" style={{ marginTop: 6 }}>
                  {w}
                </div>
              ))}
              <div className="row-between" style={{ marginTop: 10 }}>
                <strong>Total: Rs {preview.total}</strong>
                <button className="btn btn-primary" disabled={busy} onClick={handleConfirmOrder}>
                  {preview.high_value_required ? 'Confirm High-Value Order' : 'Confirm Order'}
                </button>
              </div>
            </div>
          )}

          <div className="card">
            <div className="row-between" style={{ marginBottom: 8 }}>
              <strong>Live Cart</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {cart?.restaurant && (
                  <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                    {cart.restaurant.name}
                  </span>
                )}
                {cart?.items?.length > 0 && (
                  <button type="button" className="btn btn-sm" onClick={handleClearCart}>
                    Clear
                  </button>
                )}
              </div>
            </div>
            {!cart?.items?.length ? (
              <div style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>Your cart is empty.</div>
            ) : (
              <>
                {cart.items.map((item) => (
                  <div
                    key={item.dish_id}
                    className="row-between"
                    style={{ marginBottom: 8, fontSize: '0.9rem' }}
                  >
                    <div>
                      <div>{item.name}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        Rs {item.unit_price} each
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => handleUpdateCartItem(item.dish_id, item.quantity - 1)}
                      >
                        -
                      </button>
                      <span>{item.quantity}</span>
                      <button
                        className="btn btn-sm"
                        onClick={() => handleUpdateCartItem(item.dish_id, item.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
                {cart.warnings?.map((w, i) => (
                  <div key={i} className="pill red" style={{ marginBottom: 8 }}>
                    {w}
                  </div>
                ))}
                <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  <div>
                    <strong>Total: Rs {cart.total}</strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      ETA: {cart.eta_minutes} mins
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={handlePreviewOrder}
                  >
                    {preview ? 'Refresh Preview' : 'Preview Order'}
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="card">
            <div className="row-between" style={{ marginBottom: 8 }}>
              <strong>Orders</strong>
              <button className="btn btn-sm" onClick={refreshCommerce}>
                Refresh
              </button>
            </div>
            {orders.length === 0 ? (
              <div style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>No orders placed yet.</div>
            ) : (
              orders.map((o) => (
                <div
                  key={o.order_id}
                  style={{
                    borderTop: '1px solid var(--border)',
                    paddingTop: 8,
                    marginTop: 8,
                    fontSize: '0.88rem',
                  }}
                >
                  <div className="row-between">
                    <strong>{o.order_id}</strong>
                    <span className={`pill ${o.status === 'CANCELLED' ? 'red' : 'green'}`}>
                      {o.status}
                    </span>
                  </div>
                  <div style={{ color: 'var(--muted)' }}>
                    {o.restaurant_name} • Rs {o.total} • ETA {o.eta_minutes}m
                  </div>
                  {o.can_cancel && (
                    <button
                      className="btn btn-sm"
                      style={{ marginTop: 6 }}
                      onClick={() => handleCancelOrder(o.order_id)}
                    >
                      Cancel order
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
