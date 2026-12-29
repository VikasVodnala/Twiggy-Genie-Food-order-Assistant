
import type {
  Address,
  AuthContextData,
  CartView,
  OrderPreview,
  OrderView,
  RestaurantItem,
  DishItem,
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
    // Storage may be unavailable.
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);

  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...init, headers });
  const responseText = await response.text();

  let data: any = {};

  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new ApiError(
        response.status,
        `API returned a non-JSON response (HTTP ${response.status}). Please check the deployment's API routing and runtime logs.`,
      );
    }
  }

  if (!response.ok) {
    const errorData = data.error;
    throw new ApiError(
      response.status,
      errorData?.message ?? data.message ?? errorData ?? 'Something went wrong',
      errorData?.code ?? data.code,
      errorData?.details ?? data.details,
    );
  }

  return data as T;
}

function queryString(params?: Record<string, unknown>): string {
  if (!params) return '';

  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }

  const result = search.toString();
  return result ? `?${result}` : '';
}

export const api = {
  request,

  get<T>(path: string): Promise<T> {
    return request<T>(path);
  },

  post<T>(path: string, body?: unknown): Promise<T> {
    return request<T>(path, {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },

  put<T>(path: string, body?: unknown): Promise<T> {
    return request<T>(path, {
      method: 'PUT',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },

  patch<T>(path: string, body?: unknown): Promise<T> {
    return request<T>(path, {
      method: 'PATCH',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },

  delete<T>(path: string): Promise<T> {
    return request<T>(path, { method: 'DELETE' });
  },

  // Authentication
  login(email: string, password: string): Promise<any> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  signup(data: Record<string, unknown>): Promise<any> {
    return request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  me(): Promise<any> {
    return request('/api/auth/me');
  },

  logout(): Promise<any> {
    return request('/api/auth/logout', { method: 'POST' });
  },

  // Profile and addresses
  updateProfile(data: Record<string, unknown>): Promise<any> {
    return request('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  addAddress(data: Record<string, unknown>): Promise<any> {
    return request('/api/profile/addresses', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Restaurants and dishes
  searchRestaurants(params?: Record<string, unknown>): Promise<any> {
    return request(`/api/restaurants${queryString(params)}`);
  },

  getDishes(params?: Record<string, unknown>): Promise<any> {
    return request(`/api/dishes${queryString(params)}`);
  },

  getMenu(
    restaurantId: string,
    category?: string,
    query?: string,
  ): Promise<any> {
    return request(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${queryString({
        category,
        q: query,
      })}`,
    );
  },

  // Cart
  getCart(): Promise<any> {
    return request('/api/cart');
  },

  addToCart(
    dishId: string,
    quantity = 1,
    replaceExisting = false,
  ): Promise<any> {
    return request('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({
        dish_id: dishId,
        quantity,
        replace_existing: replaceExisting,
      }),
    });
  },

  updateCartItem(itemId: string, quantity: number): Promise<any> {
    return request(`/api/cart/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    });
  },

  removeCartItem(itemId: string): Promise<any> {
    return request(`/api/cart/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  },

  clearCart(): Promise<any> {
    return request('/api/cart', { method: 'DELETE' });
  },

  // Orders
  previewOrder(): Promise<OrderPreview> {
    return request('/api/orders/preview', { method: 'POST' });
  },

  placeOrder(data: Record<string, unknown>): Promise<OrderView> {
    return request('/api/orders', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  listOrders(): Promise<any> {
    return request('/api/orders');
  },

  cancelOrder(orderId: string, reason: string): Promise<any> {
    return request(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // Genie conversations
  listConversations(): Promise<any> {
    return request('/api/genie/conversations');
  },

  getConversation(id: string): Promise<any> {
    return request(`/api/genie/conversations/${encodeURIComponent(id)}`);
  },

  genieChat(data: Record<string, unknown>): Promise<any> {
    return request('/api/genie/chat', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};
