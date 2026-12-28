
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CartPanel } from '../components/CartPanel';
import { AllergenNotice, DietaryBadge, SpiceBadge } from '../components/DietaryBadge';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatRupees, type GenieChatMessage, type ToolTraceEntry } from '../lib/types';

const PROMPT_CHIPS = [
  'Spicy vegetarian dinner under ₹300, no peanuts',
  'Jain-friendly food under ₹250',
  'Something filling in 25 minutes',
  'Dairy-free spicy meal under ₹250',
  'Repeat my last order',
];

function ToolTraceAccordion({ trace }: { trace: ToolTraceEntry[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!trace.length) return null;

  return (
    <div className="mb-2.5 space-y-1">
      {trace.map((step) => {
        const isOpen = expandedId === step.id;

        return (
          <div
            key={step.id}
            className="overflow-hidden rounded-xl border border-[#E7E2F7] bg-[#FAF8FE] text-xs"
          >
            <button
              type="button"
              onClick={() => setExpandedId(isOpen ? null : step.id)}
              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[#F3F0FC]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {step.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#218653]" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#C93636]" />
                )}
                <span className="truncate font-semibold text-[#3C3559]">
                  {step.label}
                </span>
              </span>

              <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-[#70757D] tabular-nums">
                <span className="uppercase">{step.status}</span>
                <span>{step.duration_ms}ms</span>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </span>
            </button>

            {isOpen && (
              <div className="space-y-1 border-t border-[#E7E2F7] bg-white px-3 py-2 text-[11px] text-[#555B64]">
                <p>
                  <strong className="text-[#6C55C7]">Tool:</strong>{' '}
                  <code>{step.tool_name}</code>
                </p>
                <p>
                  <strong>Inputs:</strong>{' '}
                  <code className="break-all text-[10px]">
                    {JSON.stringify(step.input_summary)}
                  </code>
                </p>
                <p>
                  <strong>Result:</strong> {step.result_summary}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SimpleMarkdown({ text }: { text: string }) {
  const lines = text.split('\n');

  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {lines.map((line, i) => {
        if (!line.trim()) {
          return <div key={i} className="h-1" />;
        }

        const parts = line.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);

        return (
          <p key={i}>
            {parts.map((part, idx) => {
              if (part.startsWith('**') && part.endsWith('**')) {
                return <strong key={idx}>{part.slice(2, -2)}</strong>;
              }

              if (part.startsWith('_') && part.endsWith('_')) {
                return (
                  <em key={idx} className="text-[#70757D]">
                    {part.slice(1, -1)}
                  </em>
                );
              }

              return <span key={idx}>{part}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
}

export function GeniePage() {
  const {
    auth,
    cart,
    refreshCart,
    refreshActiveOrder,
    setPreview,
    addToCart,
    toast,
  } = useApp();

  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<
    Array<{ id: string; title: string; state: string }>
  >([]);

  const [activeConvId, setActiveConvId] = useState<string | undefined>();
  const [messages, setMessages] = useState<GenieChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const consumedPromptRef = useRef(false);

  const loadConversations = async () => {
    if (!auth) return;

    try {
      const { conversations: list } = await api.listConversations();
      setConversations(list);
    } catch {
      // Ignore conversation loading errors.
    }
  };

  useEffect(() => {
    void loadConversations();
  }, [auth?.user.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const sendMessage = async (
    text: string,
    action?: 'confirm_order' | 'confirm_high_value' | 'preview'
  ) => {
    const trimmed = text.trim();

    if (!trimmed || sending || !auth) return;

    setSending(true);
    setInput('');

    const optimisticUser: GenieChatMessage = {
      id: `tmp_u_${Date.now()}`,
      role: 'user',
      content: trimmed,
      tool_trace: [],
      created_at: new Date().toISOString(),
    };

    setMessages((prev: GenieChatMessage[]) => [...prev, optimisticUser]);

    try {
      const res = await api.genieChat({
        message: trimmed,
        conversation_id: activeConvId,
        action,
      });

      setActiveConvId(res.conversation_id);

      const assistantMsg: GenieChatMessage = {
        id: `tmp_a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        tool_trace: res.tool_trace,
        recommendations: res.recommendations,
        preview: res.preview,
        order: res.order,
        clarification: res.clarification,
        high_value_prompt: res.high_value_prompt,
        created_at: new Date().toISOString(),
      };

      setMessages((prev: GenieChatMessage[]) => [...prev, assistantMsg]);

      if (res.cart_updated || res.order) {
        await Promise.all([refreshCart(), refreshActiveOrder()]);
      }

      void loadConversations();
    } catch (err) {
      toast(
        err instanceof Error
          ? err.message
          : 'Genie could not process your request.',
        'error'
      );

      setMessages((prev: GenieChatMessage[]) => [
        ...prev,
        {
          id: `tmp_err_${Date.now()}`,
          role: 'assistant',
          content:
            'Something went wrong reaching our commerce service. Your cart is safe — please retry.',
          tool_trace: [],
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  // Auto-run prompt passed from Home hero (?prompt=...)
  useEffect(() => {
    const initialPrompt = searchParams.get('prompt');

    if (initialPrompt && auth && !consumedPromptRef.current) {
      consumedPromptRef.current = true;
      setSearchParams({}, { replace: true });
      void sendMessage(initialPrompt);
    }
  }, [auth, searchParams]);

  const handleOpenConversation = async (id: string) => {
    try {
      const data = await api.getConversation(id);

      setActiveConvId(data.id);

      type ConversationMessage = {
        id: string;
        role: GenieChatMessage['role'];
        content: string;
        tool_trace: ToolTraceEntry[];
        metadata: Record<string, unknown>;
        created_at: string;
      };

      // Explicitly type the API response before mapping it. This avoids
      // implicit-any inference for the map callback in strict TypeScript builds.
      const conversationMessages = data.messages as ConversationMessage[];

      const mappedMessages: GenieChatMessage[] = conversationMessages.map(
        (m: ConversationMessage): GenieChatMessage => ({
          id: m.id,
          role: m.role,
          content: m.content,
          tool_trace: m.tool_trace,
          recommendations:
            (m.metadata.recommendations as GenieChatMessage['recommendations']) ?? [],
          preview:
            (m.metadata.preview as GenieChatMessage['preview']) ?? null,
          order:
            (m.metadata.order as GenieChatMessage['order']) ?? null,
          clarification:
            (m.metadata.clarification as GenieChatMessage['clarification']) ?? null,
          high_value_prompt: Boolean(m.metadata.high_value_prompt),
          created_at: m.created_at,
        })
      );

      setMessages(mappedMessages);
    } catch {
      toast('Could not load conversation.', 'error');
    }
  };

  const handleNewChat = () => {
    setActiveConvId(undefined);
    setMessages([]);
  };

  const handlePreviewFromCart = async () => {
    if (!auth) return;

    setPreviewLoading(true);

    try {
      await sendMessage('Preview my order', 'preview');
      setMobileCartOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  if (!auth) {
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center px-4 py-20 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#F3F0FC] text-[#6C55C7]">
          <Sparkles className="h-8 w-8" />
        </div>

        <h1 className="mt-5 font-display text-2xl font-extrabold text-[#202124]">
          Sign in to chat with Genie
        </h1>

        <p className="mt-2 text-sm text-[#70757D]">
          Genie needs your authenticated diet, allergen profile, and delivery address
          so every recommendation and cart update is safely verified.
        </p>

        <div className="mt-6 flex gap-3">
          <Link
            to="/login"
            className="rounded-xl bg-[#6C55C7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5842B0]"
          >
            Sign in
          </Link>

          <Link
            to="/signup"
            className="rounded-xl border border-[#F0E7E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#202124]"
          >
            Create account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-[calc(100vh-4rem-4rem)] max-w-[1440px] overflow-hidden md:h-[calc(100vh-4rem)]">
      {/* Left Rail */}
      <aside className="hidden w-[236px] shrink-0 flex-col border-r border-[#F0E7E1] bg-white p-3.5 xl:flex">
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#6C55C7] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#5842B0]"
        >
          <MessageSquarePlus className="h-4 w-4" />
          New chat
        </button>

        <div className="mt-5 flex-1 overflow-y-auto nice-scroll">
          <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wide text-[#70757D]">
            Recent chats
          </p>

          <div className="space-y-1">
            {conversations.length === 0 ? (
              <p className="px-1 text-xs text-[#9CA3AF]">
                No conversations yet.
              </p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void handleOpenConversation(c.id)}
                  className={`w-full truncate rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                    activeConvId === c.id
                      ? 'bg-[#F3F0FC] text-[#6C55C7]'
                      : 'text-[#555B64] hover:bg-[#FAF6F3]'
                  }`}
                >
                  {c.title}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="space-y-2 border-t border-[#F0E7E1] pt-3">
          <Link
            to="/profile"
            className="block rounded-xl bg-[#FFF9F5] p-2.5 text-xs transition hover:bg-[#FFF0E9]"
          >
            <p className="font-bold text-[#202124]">Saved preferences</p>

            <p className="mt-0.5 text-[11px] text-[#70757D]">
              {(auth.profile.diet ?? 'Any').toUpperCase()} · {auth.profile.city}
              {auth.profile.allergens.length > 0
                ? ` · No ${auth.profile.allergens.join(', ')}`
                : ''}
            </p>
          </Link>

          <Link
            to="/restaurants"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#F0E7E1] py-2 text-xs font-semibold text-[#202124] hover:border-[#F05A28]/40"
          >
            <Compass className="h-3.5 w-3.5 text-[#F05A28]" />
            Browse restaurants
          </Link>
        </div>
      </aside>

      {/* Center Conversation Column */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#FFF9F5]">
        <div className="flex items-center justify-between gap-2 border-b border-[#F0E7E1] bg-white px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F0FC] px-2.5 py-0.5 font-bold text-[#6C55C7]">
              <Sparkles className="h-3 w-3" />
              Genie AI
            </span>

            <Link
              to="/profile"
              className="truncate text-[#555B64] hover:text-[#202124]"
              title="Edit safety profile"
            >
              <strong>{(auth.profile.diet ?? 'Any').toUpperCase()}</strong>
              {auth.profile.allergens.length > 0 &&
                ` · No ${auth.profile.allergens.join(', ')}`}
              {` · Deliver to ${auth.defaultAddress?.area ?? auth.profile.city} · Budget ${formatRupees(auth.profile.default_budget_paise)}`}
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#F0E7E1] bg-[#FFF9F5] px-2.5 py-1 text-xs font-semibold text-[#202124] lg:hidden"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[#F05A28]" />
            <span className="tabular-nums">{cart?.item_count ?? 0}</span>
          </button>
        </div>

        {/* Messages Area */}
        <div className="nice-scroll flex-1 overflow-y-auto px-4 py-5">
          {messages.length === 0 ? (
            <div className="mx-auto flex max-w-xl flex-col items-center pt-8 text-center sm:pt-14">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#6C55C7] text-white shadow-md">
                <Sparkles className="h-7 w-7" />
              </div>

              <h1 className="mt-4 font-display text-2xl font-extrabold text-[#202124] sm:text-3xl">
                Hi, I'm Genie. What should we eat?
              </h1>

              <p className="mt-2 text-sm text-[#70757D]">
                Every recommendation runs through the same backend safety checks as
                our MCP server — diet, allergens, ETA, and total payable budget.
              </p>

              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {PROMPT_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => void sendMessage(chip)}
                    className="rounded-full border border-[#DDD5F3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4B3B96] transition hover:border-[#6C55C7] hover:bg-[#F3F0FC]"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${
                    msg.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F3F0FC] text-[#6C55C7]">
                      <Bot className="h-4 w-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-[88%] ${
                      msg.role === 'user'
                        ? 'rounded-2xl rounded-tr-sm bg-[#202124] px-4 py-2.5 text-white'
                        : 'flex-1 rounded-2xl rounded-tl-sm border border-[#F0E7E1] bg-white p-4 text-[#202124] shadow-sm'
                    }`}
                  >
                    {msg.role === 'assistant' && msg.tool_trace.length > 0 && (
                      <ToolTraceAccordion trace={msg.tool_trace} />
                    )}

                    <SimpleMarkdown text={msg.content} />

                    {/* Inline Dish Recommendation Cards */}
                    {msg.recommendations && msg.recommendations.length > 0 && (
                      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                        {msg.recommendations.map((d) => (
                          <div
                            key={d.id}
                            className="flex gap-2.5 rounded-xl border border-[#F0E7E1] bg-[#FFFDFB] p-2.5"
                          >
                            <img
                              src={d.image_url}
                              alt={d.name}
                              className="h-16 w-16 shrink-0 rounded-lg object-cover"
                            />

                            <div className="flex min-w-0 flex-1 flex-col">
                              <div className="flex flex-wrap items-center gap-1">
                                <DietaryBadge
                                  isVeg={d.is_veg}
                                  containsEgg={d.contains_egg}
                                  isJainFriendly={d.is_jain_friendly}
                                />
                                <SpiceBadge level={d.spice_level} />
                              </div>

                              <p className="mt-1 truncate text-xs font-bold text-[#202124]">
                                {d.name}
                              </p>

                              <p className="truncate text-[10px] text-[#70757D]">
                                {d.restaurant_name} · {d.eta ? `${d.eta.eta_min_minutes}m` : ''}
                              </p>

                              <div className="mt-1">
                                <AllergenNotice
                                  contains={d.allergens_contains}
                                  mayContain={d.allergens_may_contain}
                                  status={d.allergen_data_status}
                                  compact
                                />
                              </div>

                              <div className="mt-auto flex items-center justify-between pt-1.5">
                                <span className="text-[11px] font-bold text-[#202124] tabular-nums">
                                  {formatRupees(d.price_paise)}
                                  {d.estimated_total_paise && (
                                    <span className="ml-1 font-normal text-[#70757D]">
                                      (~{formatRupees(d.estimated_total_paise)} total)
                                    </span>
                                  )}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => void addToCart(d.id, 1)}
                                  className="rounded-lg bg-[#F05A28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#C9431B]"
                                >
                                  Add
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Inline Verified Order Preview Card */}
                    {msg.preview && (
                      <div className="mt-3 rounded-xl border border-[#218653]/30 bg-[#F2FBF6] p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 font-bold text-[#196B42]">
                            <ShieldCheck className="h-4 w-4" />
                            Order Preview · {msg.preview.restaurant.name}
                          </span>

                          <span className="font-mono text-[10px] text-[#196B42]/75">
                            {msg.preview.confirmation_id.slice(0, 12)}…
                          </span>
                        </div>

                        <ul className="mt-2 space-y-1 text-[#202124]">
                          {msg.preview.items.map((it) => (
                            <li
                              key={it.id}
                              className="flex justify-between tabular-nums"
                            >
                              <span>
                                {it.quantity}× {it.dish_name}
                              </span>
                              <span>{formatRupees(it.line_total_paise)}</span>
                            </li>
                          ))}
                        </ul>

                        <div className="mt-2 flex justify-between border-t border-[#218653]/20 pt-2 text-sm font-bold text-[#196B42] tabular-nums">
                          <span>Total payable (incl. fees & GST)</span>
                          <span>{formatRupees(msg.preview.pricing.total_paise)}</span>
                        </div>

                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setPreview(msg.preview!)}
                            className="rounded-lg border border-[#218653]/35 bg-white px-3 py-1.5 text-xs font-semibold text-[#196B42]"
                          >
                            Full breakdown
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void sendMessage('Yes, confirm and place order', 'confirm_order')
                            }
                            disabled={sending}
                            className="rounded-lg bg-[#218653] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#196B42]"
                          >
                            Confirm and place order
                          </button>
                        </div>
                      </div>
                    )}

                    {/* High-Value Extra Confirmation Action */}
                    {msg.high_value_prompt && !msg.preview && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() =>
                            void sendMessage('Yes, confirm above ₹2,000', 'confirm_high_value')
                          }
                          disabled={sending}
                          className="rounded-xl bg-[#B7791F] px-4 py-2 text-xs font-bold text-white hover:bg-[#966215]"
                        >
                          Confirm High-Value Order (&gt; ₹2,000)
                        </button>
                      </div>
                    )}

                    {/* Placed Order Tracking Card */}
                    {msg.order && (
                      <div className="mt-3 flex items-center justify-between rounded-xl border border-[#218653]/25 bg-[#F2FBF6] px-3.5 py-2.5 text-xs">
                        <div>
                          <p className="font-bold text-[#196B42]">
                            {msg.order.id} · {msg.order.status.replace(/_/g, ' ')}
                          </p>

                          <p className="text-[#196B42]/80 tabular-nums">
                            {msg.order.restaurant_name} · {formatRupees(msg.order.total_paise)}
                          </p>
                        </div>

                        <Link
                          to={`/orders?selected=${encodeURIComponent(msg.order.id)}`}
                          className="rounded-lg bg-[#218653] px-3 py-1.5 font-semibold text-white"
                        >
                          Track order
                        </Link>
                      </div>
                    )}

                    {/* Clarification Chips */}
                    {msg.clarification && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {msg.clarification.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => void sendMessage(opt)}
                            className="rounded-full border border-[#DDD5F3] bg-[#FAF8FE] px-3 py-1 text-xs font-semibold text-[#5B45B3] hover:bg-[#F3F0FC]"
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex items-center gap-2 text-xs font-medium text-[#6C55C7]">
                  <Wrench className="h-4 w-4 animate-spin" />
                  Genie is checking menus, diet, allergens, and total budget…
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>

        {/* Fixed Bottom Composer */}
        <div className="border-t border-[#F0E7E1] bg-white p-3.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="mx-auto flex max-w-3xl items-end gap-2"
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder="Tell Genie what you're craving… (Enter to send, Shift+Enter for new line)"
              className="max-h-28 min-h-[44px] flex-1 resize-none rounded-xl border border-[#DDD5F3] bg-[#FAF8FE] px-3.5 py-2.5 text-sm text-[#202124] outline-none transition focus:border-[#6C55C7] focus:bg-white focus:ring-4 focus:ring-[#6C55C7]/10"
            />

            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#6C55C7] text-white transition hover:bg-[#5842B0] disabled:cursor-not-allowed disabled:bg-[#D5CFE6]"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>

      {/* Right Live Shared Cart Panel */}
      <aside className="hidden w-[336px] shrink-0 flex-col border-l border-[#F0E7E1] bg-white p-4 lg:flex">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#202124]">Live Shared Cart</h2>

          <span className="rounded-full bg-[#FFF0E9] px-2 py-0.5 text-[10px] font-bold text-[#C9431B]">
            SYNCED
          </span>
        </div>

        <div className="min-h-0 flex-1">
          <CartPanel
            onPreviewOrder={handlePreviewFromCart}
            previewLoading={previewLoading}
          />
        </div>
      </aside>

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 flex items-end lg:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileCartOpen(false)}
          />

          <div className="relative z-10 max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#202124]">Shared Cart</h2>

              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                aria-label="Close cart sheet"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <CartPanel
              onPreviewOrder={handlePreviewFromCart}
              previewLoading={previewLoading}
              compact
            />
          </div>
        </div>
      )}
    </div>
  );
}
