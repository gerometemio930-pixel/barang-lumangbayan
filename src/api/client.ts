import { User, ServiceCatalogItem, ServiceRequest, Announcement, CommunityConcern, AuditLogItem, RequestStatus, PortalNotification } from '../types';

let inMemoryToken: string | null = null;

export const authStorage = {
  getToken(): string | null {
    return inMemoryToken;
  },
  setToken(token: string) {
    inMemoryToken = token || null;
  },
  clearToken() {
    inMemoryToken = null;
  }
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = authStorage.getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers as Record<string, string> || {})
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}: Failed to perform action`);
  }

  return data as T;
}

export const api = {
  // Auth
  async login(identifier: string, password: string): Promise<{ user: User; token: string }> {
    const res = await request<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password })
    });
    authStorage.setToken(res.token);
    return res;
  },

  async register(data: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    purok?: string;
    address?: string;
    username?: string;
  }): Promise<{ user: User; token: string }> {
    const res = await request<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data)
    });
    authStorage.setToken(res.token);
    return res;
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      authStorage.clearToken();
    }
  },

  async forgotPassword(email: string, newPassword?: string): Promise<{ success: boolean; message: string; verified?: boolean }> {
    return request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email, newPassword })
    });
  },

  async getMe(): Promise<{ user: User }> {
    return request<{ user: User }>('/api/auth/me');
  },

  async updateProfile(data: Partial<User>): Promise<{ user: User }> {
    return request<{ user: User }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  // Services
  async getServices(): Promise<ServiceCatalogItem[]> {
    return request<ServiceCatalogItem[]>('/api/services');
  },

  async updateService(id: string, data: { fee?: number; isOnlineEnabled?: boolean; requirements?: any[] }): Promise<{ success: boolean }> {
    return request(`/api/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  // Requests
  async getRequests(): Promise<ServiceRequest[]> {
    return request<ServiceRequest[]>('/api/requests');
  },

  async getRequestHistory(id: string): Promise<{ requestId: string; referenceNumber: string; status: string; history: any[] }> {
    return request(`/api/requests/${encodeURIComponent(id)}/history`);
  },

  async createRequest(data: {
    serviceId: string;
    serviceName: string;
    purpose: string;
    customDetails?: string;
    fee?: number;
    submittedDocuments: any[];
  }): Promise<ServiceRequest> {
    return request<ServiceRequest>('/api/requests', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateRequestStatus(
    id: string,
    data: {
      status: RequestStatus;
      adminNote?: string;
      captainRemarks?: string;
      declineReason?: string;
      orNumber?: string;
      pickupDate?: string;
      certificateNumber?: string;
    }
  ): Promise<{ success: boolean; certificateNumber?: string; request?: ServiceRequest }> {
    return request(`/api/requests/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    });
  },

  async cancelRequest(
    id: string,
    reason?: string
  ): Promise<{ success: boolean; request?: ServiceRequest }> {
    return request(`/api/requests/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason })
    });
  },

  // Notifications
  async getNotifications(): Promise<PortalNotification[]> {
    return request<PortalNotification[]>('/api/notifications');
  },

  async markNotificationRead(id: string): Promise<{ success: boolean }> {
    return request(`/api/notifications/${id}/read`, { method: 'PATCH' });
  },

  async markAllNotificationsRead(): Promise<{ success: boolean }> {
    return request('/api/notifications/read-all', { method: 'PATCH' });
  },

  // Announcements
  async getAnnouncements(): Promise<Announcement[]> {
    return request<Announcement[]>('/api/announcements');
  },

  async createAnnouncement(data: { title: string; body: string; category: string }): Promise<Announcement> {
    return request<Announcement>('/api/announcements', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteAnnouncement(id: string): Promise<void> {
    return request(`/api/announcements/${id}`, { method: 'DELETE' });
  },

  async togglePinAnnouncement(id: string): Promise<void> {
    return request(`/api/announcements/${id}/pin`, { method: 'PATCH' });
  },

  // Concerns
  async getConcerns(): Promise<CommunityConcern[]> {
    return request<CommunityConcern[]>('/api/concerns');
  },

  async createConcern(data: { category: string; subject: string; description: string; isUrgent?: boolean }): Promise<{ id: string; referenceNumber: string }> {
    return request('/api/concerns', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  // Admin
  async getAdminResidents(): Promise<User[]> {
    return request<User[]>('/api/admin/residents');
  },

  async getAdminAuditLogs(): Promise<AuditLogItem[]> {
    return request<AuditLogItem[]>('/api/admin/audit-logs');
  },

  // Public Track Lookup
  async trackReference(ref: string): Promise<any> {
    return request(`/api/track/${encodeURIComponent(ref)}`);
  }
};
