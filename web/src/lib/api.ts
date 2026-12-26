import type {
  Address,
  AuthContextData,
  CartView,
  DietType,
  DishItem,
  OrderPreview,
  OrderView,
  RestaurantItem,
  ToolTraceEntry,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    throw new ApiError(res.status, data.error || res.statusText || 'Request failed', data.code, data.details);
  }
  return data as T;
}

export const api = {
  // Auth
  signup: (payload: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    city: string;
    diet: DietType | null;
    allergens: string[];
    defaultBudgetRupees: number;
    address?: { label?: string; line1: string; area: string; pincode: string };
  }) => request<{ token: string; auth: AuthContextData }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  login: (email: string, password: string) =>
    request<{ token: string; auth: AuthContextData }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthContextData>('/api/me'),

  updateProfile: (payload: {
    name?: string;
    city?: string;
    diet?: DietType | null;
    allergens?: string[];
    default_budget_paise?: number;
  }) => request<{ auth: AuthContextData; cart: CartView }>('/api/me/profile', { method: 'PATCH', body: JSON.stringify(payload) }),

  addAddress: (payload: { label: string; line1: string; area: string; city: string; pincode: string; is_default?: boolean }) =>
    request<{ address: Address }>('/api/me/addresses', { method: 'POST', body: JSON.stringify(payload) }),

  // Catalogue
  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    }
    return request<{
      city: string;
      total_count: number;
      restaurants: RestaurantItem[];
      relaxed_hint?: string;
    }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string, category?: string, query?: string) => {
    const qs = new URLSearchParams();
    if (category) qs.set('category', category);
    if (query) qs.set('query', query);
    return request<{
      restaurant: RestaurantItem;
      categories: string[];
      dishes: DishItem[];
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${qs.toString()}`);
  },

  getDishes: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    }
    return request<{ dishes: DishItem[] }>(`/api/dishes?${qs.toString()}`);
  },

  // Cart
  getCart: () => request<CartView>('/api/cart'),
  addToCart: (dish_id: string, quantity = 1, replace_restaurant = false) =>
    request<CartView>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_restaurant }),
    }),
  updateCartItem: (itemId: string, quantity: number) =>
    request<CartView>(`/api/cart/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  removeCartItem: (itemId: string) =>
    request<CartView>(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),
  clearCart: () => request<CartView>('/api/cart', { method: 'DELETE' }),

  // Orders
  previewOrder: (address_id?: string) =>
    request<OrderPreview>('/api/orders/preview', { method: 'POST', body: JSON.stringify({ address_id }) }),
  placeOrder: (payload: { confirmation_id: string; idempotency_key?: string; high_value_confirmed?: boolean }) =>
    request<OrderView>('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  listOrders: () => request<{ orders: OrderView[] }>('/api/orders'),
  getOrder: (id: string) => request<OrderView>(`/api/orders/${encodeURIComponent(id)}`),
  cancelOrder: (id: string, reason?: string) =>
    request<OrderView>(`/api/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Genie
  listConversations: () =>
    request<{ conversations: Array<{ id: string; title: string; state: string; updated_at: string }> }>(
      '/api/genie/conversations'
    ),
  getConversation: (id: string) =>
    request<{
      id: string;
      title: string;
      state: string;
      pending_confirmation_id: string | null;
      messages: Array<{
        id: string;
        role: 'user' | 'assistant';
        content: string;
        tool_trace: ToolTraceEntry[];
        metadata: Record<string, unknown>;
        created_at: string;
      }>;
    }>(`/api/genie/conversations/${encodeURIComponent(id)}`),

  genieChat: (payload: {
    message: string;
    conversation_id?: string;
    action?: 'confirm_order' | 'confirm_high_value' | 'preview';
  }) =>
    request<{
      conversation_id: string;
      state: string;
      reply: string;
      tool_trace: ToolTraceEntry[];
      recommendations: DishItem[];
      preview: OrderPreview | null;
      order: OrderView | null;
      clarification: { question: string; options: string[] } | null;
      cart_updated: boolean;
      high_value_prompt: boolean;
      cart: CartView;
    }>('/api/genie/chat', { method: 'POST', body: JSON.stringify(payload) }),
};
