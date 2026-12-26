
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();

  let data: any = {};

  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiError(
        res.status,
        `Expected JSON from ${path}, but received a non-JSON response. HTTP ${res.status}. Response: ${text.slice(0, 200)}`,
        'INVALID_SERVER_RESPONSE'
      );
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.error || res.statusText || 'Request failed',
      data.code,
      data.details
    );
  }

  return data as T;
}
