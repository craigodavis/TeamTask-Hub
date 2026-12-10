const API = '/api';

function getToken() {
  return localStorage.getItem('teamtask_token');
}

function headers(includeAuth = true) {
  const h = { 'Content-Type': 'application/json' };
  if (includeAuth && getToken()) h['Authorization'] = `Bearer ${getToken()}`;
  return h;
}

export async function login(email, password, company_slug) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: headers(false),
    body: JSON.stringify({ email, password, company_slug: company_slug || undefined }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error || (typeof data === 'string' ? data : 'Login failed');
    throw new Error(msg);
  }
  return data;
}

export async function register(company_id, email, password, display_name, role) {
  const res = await fetch(`${API}/auth/register`, {
    method: 'POST',
    headers: headers(false),
    body: JSON.stringify({ company_id, email, password, display_name, role }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Registration failed');
  return data;
}

export async function me() {
  const res = await fetch(`${API}/auth/me`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Not authenticated');
  return data;
}

export async function setPin(pin) {
  const res = await fetch(`${API}/auth/set-pin`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ pin }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to set PIN');
  // Remember that this device's last user has a PIN, so the login page can
  // safely show the PIN pad on return.
  localStorage.setItem('teamtask_has_pin', '1');
  return data;
}

export async function pinLogin(email, pin) {
  const res = await fetch(`${API}/auth/pin-login`, {
    method: 'POST',
    headers: headers(false),
    body: JSON.stringify({ email, pin }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Invalid PIN');
  return data;
}

export async function getLocations(kind) {
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
  const res = await fetch(`${API}/locations${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load locations');
  return data;
}

export async function transferWineInventory(body) {
  const res = await fetch(`${API}/products/inventory/transfer`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Transfer failed');
  return data;
}

// Pops the last count for a wine at a location and restores the one before it.
export async function undoWineInventoryCount({ product_id, location_id }) {
  const res = await fetch(`${API}/products/inventory/undo`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ product_id, location_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Undo failed');
  return data;
}

export async function getWineTransfers(productId) {
  const qs = productId ? `?product_id=${encodeURIComponent(productId)}` : '';
  const res = await fetch(`${API}/products/inventory/transfers${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load transfers');
  return data;
}

export async function getSquareLocations() {
  const res = await fetch(`${API}/locations/square`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Square locations');
  return data;
}

export async function createLocation(body) {
  const payload = typeof body === 'string' ? { name: body.trim() } : body;
  const res = await fetch(`${API}/locations`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create location');
  return data;
}

export async function updateLocation(id, body) {
  const res = await fetch(`${API}/locations/${id}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update location');
  return data;
}

export async function deleteLocation(id) {
  const res = await fetch(`${API}/locations/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete location');
  }
}

export async function getDaySummary(date, asUserId = null) {
  const params = new URLSearchParams({ date });
  if (asUserId) params.set('as_user_id', asUserId);
  const res = await fetch(`${API}/task-lists/day-summary?${params}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load tasks');
  return data;
}

// status: 'completed' | 'not_completed' | null (null = reset/undo)
// reason: required when status === 'not_completed'
export async function setTaskStatus(assignmentId, taskTemplateId, status, reason = null) {
  const res = await fetch(
    `${API}/task-lists/assignments/${assignmentId}/tasks/${taskTemplateId}/complete`,
    { method: 'PUT', headers: headers(), body: JSON.stringify({ status, reason }) }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update');
  return data;
}

// Legacy alias
export async function setTaskComplete(assignmentId, taskTemplateId, completed) {
  return setTaskStatus(assignmentId, taskTemplateId, completed ? 'completed' : null);
}

export async function getWageTitles() {
  const res = await fetch(`${API}/task-lists/wage-titles`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load wage titles');
  return data;
}

export async function getStaffSchedule(date) {
  const res = await fetch(`${API}/task-lists/staff-schedule?date=${encodeURIComponent(date)}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load staff schedule');
  return data;
}

export async function getActiveAnnouncements(date) {
  const q = date ? `?date=${encodeURIComponent(date)}` : '';
  const res = await fetch(`${API}/announcements/active${q}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load announcements');
  return data;
}

export async function acknowledgeAnnouncement(id) {
  const res = await fetch(`${API}/announcements/${id}/acknowledge`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to acknowledge');
  return data;
}

export async function getTaskTemplates() {
  const res = await fetch(`${API}/task-lists/templates`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load templates');
  return data;
}

export async function getAssignments(date) {
  const res = await fetch(`${API}/task-lists/assignments?date=${encodeURIComponent(date)}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load assignments');
  return data;
}

export async function createAssignment(template_id, assigned_date, assignee_id) {
  const res = await fetch(`${API}/task-lists/assignments`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ template_id, assigned_date, assignee_id: assignee_id || null }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create assignment');
  return data;
}

export async function deleteAssignment(id) {
  const res = await fetch(`${API}/task-lists/assignments/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete assignment');
  }
}

export async function getSquareSchedule(date) {
  const res = await fetch(`${API}/task-lists/square-schedule?date=${encodeURIComponent(date)}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load schedule');
  return data;
}

export async function closeAssignment(id, note) {
  const res = await fetch(`${API}/task-lists/assignments/${id}/close`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to close task list');
  return data;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export async function createTaskListTemplate(name, type, period_type, options = {}) {
  const body = { name, type, period_type };
  if (period_type === 'weekly' && options.day_of_week != null) body.day_of_week = options.day_of_week;
  if (period_type === 'monthly' && options.day_of_month != null) body.day_of_month = options.day_of_month;
  if (period_type === 'yearly' && options.recur_month != null) body.recur_month = options.recur_month;
  if (period_type === 'yearly' && options.recur_day != null) body.recur_day = options.recur_day;
  if (options.location_ids != null && Array.isArray(options.location_ids)) body.location_ids = options.location_ids;
  if (options.wage_title != null) body.wage_title = options.wage_title;
  const res = await fetch(`${API}/task-lists/templates`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create template');
  return data;
}

export { DAY_NAMES as taskDayNames, MONTH_NAMES as taskMonthNames };

export async function updateTaskListTemplate(id, body) {
  const res = await fetch(`${API}/task-lists/templates/${id}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update template');
  return data;
}

export async function deleteTaskListTemplate(id) {
  const res = await fetch(`${API}/task-lists/templates/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete template');
  }
}

export async function getTemplateTasks(templateId) {
  const res = await fetch(`${API}/task-lists/templates/${templateId}/tasks`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load tasks');
  return data;
}

export async function reorderTemplateTasks(templateId, taskIds) {
  const res = await fetch(`${API}/task-lists/templates/${templateId}/tasks/reorder`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify({ task_ids: taskIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to reorder tasks');
  return data;
}

export async function createTaskItem(templateId, title, sort_order, priority = 'must') {
  const res = await fetch(`${API}/task-lists/templates/${templateId}/tasks`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ title, sort_order, priority }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to add task');
  return data;
}

export async function updateTaskItem(taskId, body) {
  const res = await fetch(`${API}/task-lists/tasks/${taskId}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update task');
  return data;
}

export async function deleteTaskItem(taskId) {
  const res = await fetch(`${API}/task-lists/tasks/${taskId}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete task');
  }
}

export async function getAnnouncements(from, to) {
  let url = `${API}/announcements`;
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (params.toString()) url += '?' + params.toString();
  const res = await fetch(url, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load announcements');
  return data;
}

export async function uploadAnnouncementImage(file) {
  const form = new FormData();
  form.append('image', file);
  const res = await fetch(`${API}/announcements/upload-image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Image upload failed');
  }
  return res.json(); // { url }
}

export async function createAnnouncement(title, body, effective_from, effective_until, location_ids, approver_ids, is_policy) {
  const res = await fetch(`${API}/announcements`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, body, effective_from, effective_until, location_ids, approver_ids, is_policy }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to create announcement');
  return data;
}

export async function updateAnnouncement(id, body) {
  const res = await fetch(`${API}/announcements/${id}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update announcement');
  return data;
}

export async function deleteAnnouncement(id) {
  const res = await fetch(`${API}/announcements/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete announcement');
  }
}

export async function approveAnnouncement(id, status, comment) {
  const res = await fetch(`${API}/announcements/${id}/approve`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, comment }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to submit approval');
  return data;
}

export async function publishAnnouncement(id) {
  const res = await fetch(`${API}/announcements/${id}/publish`, {
    method: 'POST',
    headers: headers(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to publish announcement');
  return data;
}

export async function getPendingMyApproval() {
  const res = await fetch(`${API}/announcements/pending-my-approval`, { headers: headers() });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load pending approvals');
  return data;
}

export async function getAnnouncementAcknowledgments(id) {
  const res = await fetch(`${API}/announcements/${id}/acknowledgments`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load');
  return data;
}

export async function signPolicy(id, signedName) {
  const res = await fetch(`${API}/announcements/${id}/sign`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ signed_name: signedName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to sign policy');
  return data;
}

export async function getPolicySignatures(id) {
  const res = await fetch(`${API}/announcements/${id}/signatures`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load signatures');
  return data;
}

export async function getPolicies() {
  const res = await fetch(`${API}/announcements/policies`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load policies');
  return data;
}

export async function getIngredients() {
  const res = await fetch(`${API}/food-waste/ingredients`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load ingredients');
  return data;
}

export async function createIngredient(name) {
  const res = await fetch(`${API}/food-waste/ingredients`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ name: name.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create ingredient');
  return data;
}

export async function updateIngredient(id, name) {
  const res = await fetch(`${API}/food-waste/ingredients/${id}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify({ name: name.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update ingredient');
  return data;
}

export async function deleteIngredient(id) {
  const res = await fetch(`${API}/food-waste/ingredients/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to delete ingredient');
  }
}

export async function getFoodWasteEntries(from, to, location_id) {
  let url = `${API}/food-waste/entries`;
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (location_id) params.set('location_id', location_id);
  if (params.toString()) url += '?' + params.toString();
  const res = await fetch(url, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load entries');
  return data;
}

export async function getFoodWasteEntry(entryId) {
  const res = await fetch(`${API}/food-waste/entries/${entryId}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load entry');
  return data;
}

export async function createFoodWasteEntry(title, entry_date, location_id) {
  const body = { title, entry_date };
  if (location_id != null) body.location_id = location_id;
  const res = await fetch(`${API}/food-waste/entries`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create entry');
  return data;
}

export async function updateFoodWasteEntry(entryId, body) {
  const res = await fetch(`${API}/food-waste/entries/${entryId}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update entry');
  return data;
}

export async function addFoodWasteItem(entryId, ingredient_id, quantity, unit) {
  const res = await fetch(`${API}/food-waste/entries/${entryId}/items`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ ingredient_id, quantity, unit: unit || null }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to add item');
  return data;
}

export async function getFoodWasteReport(from, to, location_id) {
  let url = `${API}/food-waste/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  if (location_id) url += `&location_id=${encodeURIComponent(location_id)}`;
  const res = await fetch(url, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load report');
  return data;
}

export async function getTaskReport(from, to) {
  const res = await fetch(
    `${API}/task-lists/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    { headers: headers() }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load report');
  return data;
}

export async function getDebtReport(priorYear, currentYear) {
  const q = new URLSearchParams();
  if (priorYear != null) q.set('prior_year', String(priorYear));
  if (currentYear != null) q.set('current_year', String(currentYear));
  const res = await fetch(`${API}/debt/report?${q}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load debt report');
  return data;
}

export async function postDebtBalancesBulk(balances) {
  const res = await fetch(`${API}/debt/balances/bulk`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ balances }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save balances');
  return data;
}

/** debt_ceiling: number, or null / omit to clear */
export async function putDebtCeiling(debt_ceiling) {
  // Use balances/bulk so ceiling saves use the same POST route as monthly balances (avoids 404 on /debt/ceiling if that path is not deployed or routed).
  const res = await fetch(`${API}/debt/balances/bulk`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ balances: [], debt_ceiling }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save debt ceiling');
  if (!('debt_ceiling' in data)) {
    throw new Error(
      'The server accepted the request but did not save the debt ceiling. Deploy the latest API (debt routes) so optional debt_ceiling on balances/bulk is enabled.'
    );
  }
  return data;
}

export async function getCompanyUsers(companyId) {
  const res = await fetch(`${API}/companies/${companyId}/users`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load users');
  return data;
}

export async function updateUser(companyId, userId, body) {
  const res = await fetch(`${API}/companies/${companyId}/users/${userId}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update user');
  return data;
}

export async function deleteUser(companyId, userId) {
  const res = await fetch(`${API}/companies/${companyId}/users/${userId}`, {
    method: 'DELETE',
    headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete user');
  return data;
}

export async function sendPasswordResetEmail(userId) {
  const res = await fetch(`${API}/auth/send-reset-email`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ user_id: userId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to send reset email');
  return data;
}

export async function forgotPassword(email, company_slug) {
  const res = await fetch(`${API}/auth/forgot-password`, {
    method: 'POST',
    headers: headers(false),
    body: JSON.stringify({ email, company_slug: company_slug || undefined }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export async function resetPassword(token, new_password) {
  const res = await fetch(`${API}/auth/reset-password`, {
    method: 'POST',
    headers: headers(false),
    body: JSON.stringify({ token, new_password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Reset failed');
  return data;
}

export async function squareGetTeamMembers() {
  const res = await fetch(`${API}/integrations/square/team-members`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load team members');
  return data;
}

export async function squareSyncUsers() {
  const res = await fetch(`${API}/integrations/square/sync-users`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sync users failed');
  return data;
}

export async function setSquareUserExcluded(square_team_member_id, excluded) {
  const res = await fetch(`${API}/integrations/square/exclusions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ square_team_member_id, excluded }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update exclusion');
  return data;
}

export async function sendSms(user_ids, message_body) {
  const res = await fetch(`${API}/integrations/twilio/send`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ user_ids, message_body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Send failed');
  return data;
}

export async function getSmsLog() {
  const res = await fetch(`${API}/integrations/sms-log`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load log');
  return data;
}

export async function getIntegrationSettings() {
  const res = await fetch(`${API}/settings/integrations`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load settings');
  return data;
}

export async function putIntegrationSettings(body) {
  const res = await fetch(`${API}/settings/integrations`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save settings');
  return data;
}

export async function testSquareConnection(body = {}) {
  const res = await fetch(`${API}/settings/integrations/test-square`, {
    method: 'POST',
    headers: headers(),
    body: Object.keys(body).length ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.details || 'Square test failed');
  return data;
}

export async function testTwilioConnection(body = {}) {
  const res = await fetch(`${API}/settings/integrations/test-twilio`, {
    method: 'POST',
    headers: headers(),
    body: Object.keys(body).length ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Twilio test failed');
  return data;
}

export async function testMail() {
  const res = await fetch(`${API}/settings/mail/test`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Test email failed');
  return data;
}

export async function getQBOStatus() {
  const res = await fetch(`${API}/integrations/qbo/status`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load QBO status');
  return data;
}

export async function syncQBO() {
  const res = await fetch(`${API}/integrations/qbo/sync`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sync failed');
  return data;
}

export async function getQBOConnectUrl() {
  const res = await fetch(`${API}/integrations/qbo/connect-url`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to get QuickBooks connect URL');
  return data;
}

export async function disconnectQBO() {
  const res = await fetch(`${API}/integrations/qbo/disconnect`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to disconnect QuickBooks');
  return data;
}

// ── Google Business Profile ────────────────────────────────────────────────────
export async function getGBPStatus() {
  const res = await fetch(`${API}/integrations/gbp/status`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Google Business status');
  return data;
}

export async function getGBPConnectUrl() {
  const res = await fetch(`${API}/integrations/gbp/connect-url`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to get Google connect URL');
  return data;
}

export async function disconnectGBP() {
  const res = await fetch(`${API}/integrations/gbp/disconnect`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to disconnect Google Business');
  return data;
}

export async function getGBPLocations() {
  const res = await fetch(`${API}/integrations/gbp/locations`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Google locations');
  return data;
}

export async function saveGBPLocations(mapping) {
  const res = await fetch(`${API}/integrations/gbp/locations`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ mapping }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save location mapping');
  return data;
}

// ── Eventbrite ─────────────────────────────────────────────────────────────────
export async function getEventbriteStatus() {
  const res = await fetch(`${API}/integrations/eventbrite/status`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Eventbrite status');
  return data;
}
export async function getEventbriteConnectUrl() {
  const res = await fetch(`${API}/integrations/eventbrite/connect-url`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to get Eventbrite connect URL');
  return data;
}
export async function disconnectEventbrite() {
  const res = await fetch(`${API}/integrations/eventbrite/disconnect`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to disconnect Eventbrite');
  return data;
}

export async function postEventToGBP(eventId) {
  const res = await fetch(`${API}/integrations/gbp/events/${eventId}/post`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to post event to Google');
  return data;
}

export async function getEventGBPStatus(eventId) {
  const res = await fetch(`${API}/integrations/gbp/events/${eventId}/post`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Google post status');
  return data;
}

// ── Receipts ──────────────────────────────────────────────────────────────────

// ── Harvester ────────────────────────────────────────────────────────────────

export async function getHarvesterSources() {
  const res = await fetch(`${API}/harvester/sources`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load harvester sources');
  return data;
}

export async function updateHarvesterSource(id, body) {
  const res = await fetch(`${API}/harvester/sources/${id}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update harvester source');
  return data;
}

export async function runHarvesterSource(id) {
  const res = await fetch(`${API}/harvester/sources/${id}/run`, {
    method: 'POST',
    headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to trigger harvester run');
  return data;
}

export async function getHarvesterConnectorTypes() {
  const res = await fetch(`${API}/harvester/connector-types`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load connector types');
  return data;
}

export async function createHarvesterSource(body) {
  const res = await fetch(`${API}/harvester/sources`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create harvester source');
  return data;
}

export async function deleteHarvesterSource(id) {
  const res = await fetch(`${API}/harvester/sources/${id}`, {
    method: 'DELETE',
    headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete harvester source');
  return data;
}

export async function uploadReceipts(files) {
  const formData = new FormData();
  for (const file of files) formData.append('pdfs', file);
  const res = await fetch(`${API}/receipts/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` }, // no Content-Type — let browser set boundary
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

export async function getReceipts(status, { source, vendor } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (source) params.set('source', source);
  if (vendor) params.set('vendor', vendor);
  const qs = params.toString() ? `?${params}` : '';
  const res = await fetch(`${API}/receipts${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load receipts');
  return data;
}

export async function deleteReceipt(id) {
  const res = await fetch(`${API}/receipts/${id}`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete receipt');
  return data;
}

export async function getReceipt(id) {
  const res = await fetch(`${API}/receipts/${id}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load receipt');
  return data;
}

// Fetch the receipt PDF (auth-protected) as a blob and open it in a new tab.
export async function openReceiptPdf(id) {
  const res = await fetch(`${API}/receipts/${id}/pdf`, { headers: headers() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to load PDF');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  // Release the object URL after a delay so the new tab has time to load it
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function processReceiptWithAI(receiptId) {
  const res = await fetch(`${API}/receipts/${receiptId}/process`, {
    method: 'POST',
    headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to process receipt with AI');
  return data;
}

export async function getQboImportVendors() {
  const res = await fetch(`${API}/receipts/qbo-vendors`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load QBO vendors');
  return data.vendors;
}

export async function previewQboImport({ vendorId, startDate, endDate }) {
  const res = await fetch(`${API}/receipts/qbo-preview`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ vendorId, startDate, endDate }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to preview QBO receipts');
  return data.purchases;
}

export async function importFromQbo(purchaseIds) {
  const res = await fetch(`${API}/receipts/qbo-import`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ purchaseIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'QBO import failed');
  return data.results;
}

export async function saveReceiptItems(receiptId, items) {
  const res = await fetch(`${API}/receipts/${receiptId}/items`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify({ items }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save receipt items');
  return data;
}

export async function acceptAllItems(receiptId) {
  const res = await fetch(`${API}/receipts/${receiptId}/accept-all`, {
    method: 'POST',
    headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to accept items');
  return data;
}

// ── QBO Export ───────────────────────────────────────────────────────────────

export async function getPaymentAccounts() {
  const res = await fetch(`${API}/receipts/export/payment-accounts`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load payment accounts');
  return data;
}

export async function savePaymentAccount(account_id) {
  const res = await fetch(`${API}/receipts/export/payment-accounts`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ account_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save payment account');
  return data;
}

export async function searchQBOPurchases(payment_account_id, center_date) {
  const res = await fetch(`${API}/receipts/export/search`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ payment_account_id, center_date }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to search QBO');
  return data;
}

export async function previewExport(payment_account_id) {
  const res = await fetch(`${API}/receipts/export/preview`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ payment_account_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to preview export');
  return data;
}

export async function confirmExport(exports) {
  const res = await fetch(`${API}/receipts/export/confirm`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ exports }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to confirm export');
  return data;
}

// ── Categorization Rules ──────────────────────────────────────────────────────

export async function getRules() {
  const res = await fetch(`${API}/receipts/rules`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load rules');
  return data;
}

export async function createRule(rule) {
  const res = await fetch(`${API}/receipts/rules`, { method: 'POST', headers: headers(), body: JSON.stringify(rule) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409) {
    const err = new Error(data.message || 'Rule keyword conflict');
    err.conflict = true;
    err.conflicts = data.conflicts || [];
    throw err;
  }
  if (!res.ok) throw new Error(data.error || 'Failed to create rule');
  return data;
}

export async function updateRule(id, rule) {
  const res = await fetch(`${API}/receipts/rules/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(rule) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update rule');
  return data;
}

export async function deleteRule(id) {
  const res = await fetch(`${API}/receipts/rules/${id}`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete rule');
  return data;
}

export async function reapplyRules(receiptId) {
  const res = await fetch(`${API}/receipts/${receiptId}/reapply-rules`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to re-apply rules');
  return data;
}

export async function reapplyAllRules() {
  const res = await fetch(`${API}/receipts/reapply-all-rules`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to re-apply rules');
  return data;
}

export async function categorizeAllReceipts() {
  const res = await fetch(`${API}/receipts/categorize-all`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to run AI categorization');
  return data;
}

export async function suggestRule(corrections) {
  const res = await fetch(`${API}/receipts/suggest-rule`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ corrections }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to suggest rule');
  return data;
}

// ── Amazon Order History ──────────────────────────────────────────────────────

export async function uploadAmazonCSV(file) {
  const formData = new FormData();
  formData.append('csv', file);
  const res = await fetch(`${API}/amazon-orders/upload`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${getToken()}` },
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

export async function getAmazonPayments() {
  const res = await fetch(`${API}/amazon-orders`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load amazon orders');
  return data;
}

export async function getAmazonStats() {
  const res = await fetch(`${API}/amazon-orders/stats`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load stats');
  return data;
}

export async function runAmazonSync() {
  const res = await fetch(`${API}/amazon-orders/sync`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sync failed');
  return data;
}

// ── Amazon Business settings ──────────────────────────────────────────────────

export async function getIspSettings() {
  const res = await fetch(`${API}/settings/isp`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load ISP settings');
  return data;
}

export async function putIspSettings(body) {
  const res = await fetch(`${API}/settings/isp`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save ISP settings');
  return data;
}

export async function getAmazonSettings() {
  const res = await fetch(`${API}/settings/amazon`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Amazon settings');
  return data;
}

export async function putAmazonSettings(body) {
  const res = await fetch(`${API}/settings/amazon`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save Amazon settings');
  return data;
}

export async function testAmazonLogin(body) {
  const res = await fetch(`${API}/settings/amazon/test`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Test failed');
  return data;
}

// ── Sysco Shop settings ───────────────────────────────────────────────────────

export async function getSyscoSettings() {
  const res = await fetch(`${API}/settings/sysco`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Sysco settings');
  return data;
}

export async function putSyscoSettings(body) {
  const res = await fetch(`${API}/settings/sysco`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save Sysco settings');
  return data;
}

export async function testSyscoLogin(body) {
  const res = await fetch(`${API}/settings/sysco/test`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sysco login failed');
  return data;
}

export async function lookupSyscoItem(itemNumber) {
  const res = await fetch(`${API}/settings/sysco/lookup`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ item_number: itemNumber }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sysco lookup failed');
  return data;
}

// ── Card → QBO Account Mappings ───────────────────────────────────────────────

export async function getCardMappings() {
  const res = await fetch(`${API}/card-mappings`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load card mappings');
  return data;
}

export async function saveCardMapping(mapping) {
  const res = await fetch(`${API}/card-mappings`, {
    method: 'POST', headers: headers(), body: JSON.stringify(mapping),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save card mapping');
  return data;
}

export async function deleteCardMapping(id) {
  const res = await fetch(`${API}/card-mappings/${id}`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete mapping');
  return data;
}

export async function getGeneralSettings() {
  const res = await fetch(`${API}/settings/general`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load general settings');
  return data;
}

export async function patchGeneralSettings(payload) {
  const res = await fetch(`${API}/settings/general`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save general settings');
  return data;
}

export async function getSquareEmployees() {
  const res = await fetch(`${API}/settings/square-employees`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Square employees');
  return data;
}

// ── Products MDS ──────────────────────────────────────────────────────────────

export async function getProducts(params = {}) {
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''))
  ).toString();
  const res = await fetch(`${API}/products${qs ? `?${qs}` : ''}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load products');
  return data;
}

export async function getProductFilters() {
  const res = await fetch(`${API}/products/filters`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load product filters');
  return data;
}

export async function getProduct(id) {
  const res = await fetch(`${API}/products/${id}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load product');
  return data;
}

// ── Product Lines ─────────────────────────────────────────────────────────────
// A line is the wine; a product is one vintage of it.

export async function getProductLines(params = {}) {
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''))
  ).toString();
  const res = await fetch(`${API}/product-lines${qs ? `?${qs}` : ''}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load product lines');
  return data;
}

export async function getProductLine(id) {
  const res = await fetch(`${API}/product-lines/${id}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load product line');
  return data;
}

export async function createProductLine(body) {
  const res = await fetch(`${API}/product-lines`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create product line');
  return data;
}

export async function updateProductLine(id, body) {
  const res = await fetch(`${API}/product-lines/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update product line');
  return data;
}

export async function getUnassignedProducts(lineId) {
  const res = await fetch(`${API}/product-lines/${lineId}/unassigned`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load unassigned products');
  return data;
}

export async function attachProductsToLine(lineId, productIds) {
  const res = await fetch(`${API}/product-lines/${lineId}/attach`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ product_ids: productIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to attach products');
  return data;
}

// ── Wine Inventory ─────────────────────────────────────────────────────────────

export async function getWineInventoryList(locationId, { allWines } = {}) {
  const qs = new URLSearchParams({ location_id: locationId });
  // Only meaningful at a library location, where the list is otherwise just the
  // wines flagged as library.
  if (allWines) qs.set('all_wines', 'true');
  const res = await fetch(`${API}/products/inventory?${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load inventory list');
  return data;
}

export async function saveWineInventoryCount({
  product_id, location_id, rows, cases, bottles, library_cases, library_bottles,
}) {
  const res = await fetch(`${API}/products/inventory`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    // This destructures explicitly rather than spreading a body object, so any
    // field not named here is dropped in silence — rows went missing exactly
    // that way. Add new count fields in BOTH places.
    body: JSON.stringify({
      product_id, location_id, rows: rows || 0, cases, bottles,
      library_cases: library_cases || 0, library_bottles: library_bottles || 0,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save count');
  return data;
}

export async function getWineInventoryReport({ asOf, locationId, allItems, excludeLocationId }) {
  const qs = new URLSearchParams({
    as_of: asOf || '',
    location_id: locationId || 'all',
    all_items: allItems ? 'true' : 'false',
    // Lets the report say "everywhere but one site" without inventing a
    // second meaning for location_id.
    ...(excludeLocationId ? { exclude_location_id: excludeLocationId } : {}),
  }).toString();
  const res = await fetch(`${API}/products/inventory/report?${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load inventory report');
  return data;
}

// ── Idaho ABC wine report ────────────────────────────────────────────────────

export async function getMenu(key) {
  const res = await fetch(`${API}/menus/${key}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load menu');
  return data;
}

export async function saveMenuOrder(key, items) {
  const res = await fetch(`${API}/menus/${key}/order`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ items }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save order');
  return data;
}

export async function printMenu(key) {
  const res = await fetch(`${API}/menus/${key}/print`, {
    method: 'POST', headers: headers(),
  });
  if (!res.ok) {
    // A missing template comes back as JSON with a usable message; anything
    // else would otherwise surface as an unreadable blob.
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to build the menu PDF');
  }
  return res.blob();
}

export async function getMenuItems(key) {
  const res = await fetch(`${API}/menus/${key}/items`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load menu items');
  return data;
}

export async function updateMenuItem(key, id, patch) {
  const res = await fetch(`${API}/menus/${key}/items/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save the item');
  return data;
}

export async function saveMenuItemOrder(key, order) {
  const res = await fetch(`${API}/menus/${key}/items/order`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ order }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save the order');
  return data;
}

export async function setGlassPricing(productId, { price_cents, is_available }) {
  const res = await fetch(`${API}/products/${productId}/glass`, {
    method: 'PUT', headers: headers(),
    body: JSON.stringify({ price_cents, is_available }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save glass pricing');
  return data;
}

export async function getCampaigns() {
  const res = await fetch(`${API}/campaigns`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load campaigns');
  return d;
}

export async function createCampaign(body) {
  const res = await fetch(`${API}/campaigns`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create campaign');
  return d;
}

export async function getCampaign(id) {
  const res = await fetch(`${API}/campaigns/${id}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load campaign');
  return d;
}

export async function saveCampaign(id, body) {
  const res = await fetch(`${API}/campaigns/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save');
  return d;
}

// Returns HTML, not JSON — fed to the preview iframe via srcdoc, because an
// iframe cannot carry the auth header a src= request would need.
export async function previewCampaign(body) {
  const res = await fetch(`${API}/campaigns/preview`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  return res.text();
}

export async function getCampaignSource(kind) {
  const res = await fetch(`${API}/campaigns/sources/${kind}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load options');
  return d.options || [];
}

export async function duplicateCampaign(id) {
  const res = await fetch(`${API}/campaigns/${id}/duplicate`, {
    method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to duplicate');
  return d;
}

export async function getCampaignLists() {
  const res = await fetch(`${API}/campaigns/lists`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load lists');
  return d;
}

export async function pushCampaign(id, listIds) {
  const res = await fetch(`${API}/campaigns/${id}/push`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ listIds }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to push to listmonk');
  return d;
}

export async function testCampaign(id, emails) {
  const res = await fetch(`${API}/campaigns/${id}/test`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ emails }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to send test');
  return d;
}

export async function getDashboard() {
  const res = await fetch(`${API}/dashboard`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load dashboard');
  return data;
}

export async function getAbcFiling(month, { rawCount = false } = {}) {
  const res = await fetch(`${API}/abc/filing/${month}${rawCount ? '?raw_count=1' : ''}`,
    { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load ABC filing');
  return data;
}

export async function getAbcFilings() {
  const res = await fetch(`${API}/abc/filings`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load ABC filing history');
  return data;
}

export async function markAbcFiled(month, notes) {
  const res = await fetch(`${API}/abc/filing/${month}/filed`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ notes: notes || null }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to record filing');
  return data;
}

export async function fillAbcPortal(month, { dryRun = false } = {}) {
  const res = await fetch(`${API}/abc/filing/${month}/portal-fill`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ dryRun }),
  });
  const data = await res.json().catch(() => ({}));
  // 422 carries a real result (blocked/failed) rather than a transport error,
  // so surface its message instead of a generic one.
  if (!res.ok && !data.status) throw new Error(data.error || 'Portal run failed');
  return data;
}

export async function getAbcPortalRun(month) {
  const res = await fetch(`${API}/abc/portal-run/${month}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load portal run');
  return data.run;
}

// ── Loyalty ──────────────────────────────────────────────────────────────────

async function loyGet(path) {
  const res = await fetch(`${API}/loyalty${path}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Loyalty request failed');
  return data;
}

export const getLoyaltyStats    = () => loyGet('/stats');
export const getLoyaltyRules    = () => loyGet('/rules');
export const getLoyaltyBalances = () => loyGet('/balances');
export const getLoyaltyLedger   = () => loyGet('/ledger');

export async function putLoyaltyRule(key, patch) {
  const res = await fetch(`${API}/loyalty/rules/${key}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save the rule');
  return data;
}

export async function runLoyaltyBackfill({ months = 12, dryRun = false } = {}) {
  const res = await fetch(`${API}/loyalty/backfill`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ months, dryRun }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Backfill failed');
  return data;
}

// ── Kindred app (friend.kindredvineyards.com) ────────────────────────────────

export async function getKindredMembers({ filter = 'all', search = '', limit = 100, offset = 0 } = {}) {
  const qs = new URLSearchParams({ filter, search, limit: String(limit), offset: String(offset) });
  const res = await fetch(`${API}/kindred-app/members?${qs}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load members');
  return data;
}

export async function getKindredSettings() {
  const res = await fetch(`${API}/kindred-app/settings`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load settings');
  return data;
}

export async function saveKindredSettings(body) {
  const res = await fetch(`${API}/kindred-app/settings`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save settings');
  return data;
}

export async function getNotificationGroups() {
  const res = await fetch(`${API}/club-notifications/groups`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load groups');
  return data;
}

export async function saveNotificationGroup(id, body) {
  const res = await fetch(`${API}/club-notifications/groups/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save group');
  return data;
}

export async function createNotificationGroup(body) {
  const res = await fetch(`${API}/club-notifications/groups`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to create group');
  return data;
}

export async function deleteNotificationGroup(id) {
  const res = await fetch(`${API}/club-notifications/groups/${id}`, {
    method: 'DELETE', headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete group');
  return data;
}

export async function getGroupAudience(id) {
  const res = await fetch(`${API}/club-notifications/groups/${id}/audience`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load audience');
  return data;
}

export async function sendNotification(body) {
  const res = await fetch(`${API}/club-notifications/sends`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to send');
  return data;
}

export async function cancelNotificationSend(id) {
  const res = await fetch(`${API}/club-notifications/sends/${id}/cancel`, {
    method: 'POST', headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to cancel');
  return data;
}

export async function getNotificationSends() {
  const res = await fetch(`${API}/club-notifications/sends`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load sends');
  return data;
}

// ── Commerce7 Settings ────────────────────────────────────────────────────────

export async function getC7Settings() {
  const res = await fetch(`${API}/settings/commerce7`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Commerce7 settings');
  return data;
}

export async function putC7Settings(payload) {
  const res = await fetch(`${API}/settings/commerce7`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save Commerce7 settings');
  return data;
}

export async function testC7Connection(body = {}) {
  const res = await fetch(`${API}/settings/commerce7/test`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Test failed');
  return data;
}

export async function importC7Products() {
  const res = await fetch(`${API}/products/import/c7`, {
    method: 'POST', headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Import failed');
  return data;
}

// ── Tax Exempt Items ──────────────────────────────────────────────────────────

export async function getSquareItems() {
  const res = await fetch(`${API}/products/square-items`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Square items');
  return data; // { items: string[] }
}

export async function getTaxExemptItems() {
  const res = await fetch(`${API}/products/tax-exempt`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load tax-exempt items');
  return data; // { items: [{id, item_name, created_at}] }
}

export async function addTaxExemptItem(itemName) {
  const res = await fetch(`${API}/products/tax-exempt`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ item_name: itemName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to add exempt item');
  return data;
}

export async function removeTaxExemptItem(id) {
  const res = await fetch(`${API}/products/tax-exempt/${id}`, {
    method: 'DELETE', headers: headers(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to remove exempt item');
  }
}

export async function getTaxGap() {
  const res = await fetch(`${API}/products/tax-gap`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to run tax gap check');
  return data; // { items, total }
}

// ── Square sync objects ──────────────────────────────────────────────────────
export async function getSquareSyncObjects() {
  const res = await fetch(`${API}/square/sync/objects`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load sync objects');
  return data; // { objects: [...] }
}

export async function updateSquareSyncObject(id, body) {
  const res = await fetch(`${API}/square/sync/objects/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update');
  return data; // { object }
}

export async function runSquareSyncObject(id) {
  const res = await fetch(`${API}/square/sync/objects/${id}/run`, {
    method: 'POST', headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sync failed');
  return data;
}

// ── Commerce7 Sync Objects ────────────────────────────────────────────────────

export async function getC7SyncObjects() {
  const res = await fetch(`${API}/commerce7/sync/objects`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load C7 sync objects');
  return data; // { objects: [...] }
}

export async function updateC7SyncObject(id, body) {
  const res = await fetch(`${API}/commerce7/sync/objects/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to update');
  return data; // { object }
}

export async function runC7SyncObject(id) {
  const res = await fetch(`${API}/commerce7/sync/objects/${id}/run`, {
    method: 'POST', headers: headers(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Sync failed');
  return data;
}

export async function getCatalogTaxGaps() {
  const res = await fetch(`${API}/products/catalog-tax-gaps`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load catalog tax gaps');
  return data; // { items: [...] }
}

export async function updateProduct(id, data) {
  const res = await fetch(`${API}/products/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update product');
  return d;
}

export async function createProduct(data) {
  const res = await fetch(`${API}/products`, {
    method: 'POST', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create product');
  return d;
}

// ── Skynet ────────────────────────────────────────────────────────────────────
export async function getSkynetConfig() {
  const res = await fetch(`${API}/skynet/config`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load Skynet config');
  return d;
}

export async function saveSkynetConfig(data) {
  const res = await fetch(`${API}/skynet/config`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save Skynet config');
  return d;
}

export async function getSkynetAgents() {
  const res = await fetch(`${API}/skynet/agents`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load agents');
  return d; // { agents: [...] }
}

export async function getSkynetSchedules() {
  const res = await fetch(`${API}/skynet/schedules`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load schedules');
  return d; // { schedules: [...] }
}

export async function createSkynetSchedule(data) {
  const res = await fetch(`${API}/skynet/schedules`, {
    method: 'POST', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create schedule');
  return d;
}

export async function updateSkynetSchedule(id, data) {
  const res = await fetch(`${API}/skynet/schedules/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update schedule');
  return d;
}

export async function deleteSkynetSchedule(id) {
  const res = await fetch(`${API}/skynet/schedules/${id}`, {
    method: 'DELETE', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete schedule');
  return d;
}

export async function runSkynetScheduleNow(id) {
  const res = await fetch(`${API}/skynet/schedules/${id}/run`, {
    method: 'POST', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to trigger schedule');
  return d;
}

export async function testSkynetRun({ agentId, prompt, name }) {
  const res = await fetch(`${API}/skynet/test`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, prompt, name }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Test run failed');
  return d;
}

// ── Ground Control (Rachio) ───────────────────────────────────────────────────
export async function getGCZones() {
  const res = await fetch(`${API}/ground-control/zones`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load zones');
  return d; // { zones: [...] }
}

export async function startGCZone(zoneId, duration_minutes) {
  const res = await fetch(`${API}/ground-control/zones/${zoneId}/start`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ duration_minutes }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to start zone');
  return d;
}

export async function stopAllGCZones() {
  const res = await fetch(`${API}/ground-control/zones/stop-all`, {
    method: 'PUT', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to stop all zones');
  return d;
}

export async function getGCSchedules() {
  const res = await fetch(`${API}/ground-control/schedules`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load schedules');
  return d; // { schedules: [...] }
}

export async function createGCSchedule(data) {
  const res = await fetch(`${API}/ground-control/schedules`, {
    method: 'POST', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create schedule');
  return d;
}

export async function updateGCSchedule(id, data) {
  const res = await fetch(`${API}/ground-control/schedules/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(data),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update schedule');
  return d;
}

export async function deleteGCSchedule(id) {
  const res = await fetch(`${API}/ground-control/schedules/${id}`, {
    method: 'DELETE', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete schedule');
  return d;
}

// ── Home Assistant ────────────────────────────────────────────────────────────
export async function getHAStates() {
  const res = await fetch(`${API}/ground-control/ha/states`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load HA states');
  return d; // { entities: [...] }
}

export async function callHAService(domain, service, data = {}) {
  const res = await fetch(`${API}/ground-control/ha/service`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ domain, service, data }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to call HA service');
  return d;
}

export async function getAiModelSettings() {
  const res = await fetch(`${API}/settings/ai-models`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load AI model settings');
  return d;
}

export async function saveAiModelSettings(settings) {
  const res = await fetch(`${API}/settings/ai-models`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ settings }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save AI model settings');
  return d;
}

// ── Recipes ──────────────────────────────────────────────────────────────────

export async function getRecipesCatalog({ status = 'unignored', search = '', page = 1, limit = 100, grocery = true } = {}) {
  const q = new URLSearchParams({ status, page, limit, grocery: grocery ? '1' : '0' });
  if (search) q.set('search', search);
  const res = await fetch(`${API}/recipes/catalog?${q}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load catalog');
  return d;
}

export async function patchRecipesCatalogItem(id, body) {
  const res = await fetch(`${API}/recipes/catalog/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update catalog item');
  return d;
}

// Create an ingredient from a catalog item and link it (+ same-product store
// rows) as sources. body: { name, description, base_unit }
export async function convertCatalogItemToIngredient(id, body) {
  const res = await fetch(`${API}/recipes/catalog/${id}/convert`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to convert to ingredient');
  return d;
}

export async function inferCatalogUnits() {
  const res = await fetch(`${API}/recipes/catalog/infer-units`, {
    method: 'POST', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Infer units failed');
  return d;
}

export async function bulkSetCatalogUnit(ids, unit) {
  const res = await fetch(`${API}/recipes/catalog/bulk-unit`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ ids, unit }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Bulk unit update failed');
  return d;
}

export async function backfillRecipesCatalog() {
  const res = await fetch(`${API}/recipes/catalog/backfill`, {
    method: 'POST', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Backfill failed');
  return d;
}

export async function getCatalogItemPurchases(id) {
  const res = await fetch(`${API}/recipes/catalog/${id}/purchases`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load purchases');
  return d;
}

export async function enrichRecipesCatalog(ids) {
  const res = await fetch(`${API}/recipes/catalog/enrich`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify(ids ? { ids } : {}),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Enrichment failed');
  return d;
}

export async function getRecipesIngredients() {
  const res = await fetch(`${API}/recipes/ingredients`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load ingredients');
  return d;
}

export async function getRecipesIngredient(id) {
  const res = await fetch(`${API}/recipes/ingredients/${id}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load ingredient');
  return d;
}

export async function createRecipesIngredient(body) {
  const res = await fetch(`${API}/recipes/ingredients`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create ingredient');
  return d;
}

export async function updateRecipesIngredient(id, body) {
  const res = await fetch(`${API}/recipes/ingredients/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update ingredient');
  return d;
}

export async function deleteRecipesIngredient(id) {
  const res = await fetch(`${API}/recipes/ingredients/${id}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete ingredient');
  return d;
}

// ── Kitchen inventory (on-hand counts per ingredient × location) ──────────────
export async function getKitchenInventory(locationId) {
  const url = locationId ? `${API}/recipes/inventory?location_id=${locationId}` : `${API}/recipes/inventory`;
  const res = await fetch(url, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load inventory');
  return d;
}

export async function updateKitchenInventoryCount(ingredientId, locationId, body) {
  const res = await fetch(`${API}/recipes/inventory/${ingredientId}/${locationId}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update count');
  return d;
}

export async function reorderKitchenInventory(locationId, order) {
  const res = await fetch(`${API}/recipes/inventory/reorder`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ location_id: locationId, order }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save order');
  return d;
}

export async function getKitchenShoppingList(locationId) {
  const url = locationId ? `${API}/recipes/shopping-list?location_id=${locationId}` : `${API}/recipes/shopping-list`;
  const res = await fetch(url, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load shopping list');
  return d;
}

// Set a per-location par level (manager). body: { par_qty, par_unit }
export async function setKitchenPar(ingredientId, locationId, body) {
  const res = await fetch(`${API}/recipes/inventory/${ingredientId}/${locationId}/par`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to set par');
  return d;
}

export async function getKitchenSettings() {
  const res = await fetch(`${API}/recipes/kitchen-settings`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load kitchen settings');
  return d;
}

// Update the single company-wide cost to shop (manager). body: { cost_to_shop }
export async function updateKitchenSettings(body) {
  const res = await fetch(`${API}/recipes/kitchen-settings`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save kitchen settings');
  return d;
}

// Kindred AI usage + estimated cost per user (manager).
export async function getAiUsageReport(days = 30) {
  const res = await fetch(`${API}/square/usage-report?days=${days}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load usage report');
  return d;
}

// Day-by-day DB vs live Square sales reconciliation.
export async function getSquareReconcile({ start, end, loc }) {
  const p = new URLSearchParams({ start, end });
  if (loc) p.set('loc', loc);
  const res = await fetch(`${API}/square/reconcile?${p.toString()}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load reconciliation');
  return d;
}

export async function getRecipes(params = {}) {
  const q = new URLSearchParams(params);
  const res = await fetch(`${API}/recipes?${q}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load recipes');
  return d;
}

export async function getRecipe(id) {
  const res = await fetch(`${API}/recipes/${id}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load recipe');
  return d;
}

export async function createRecipe(body) {
  const res = await fetch(`${API}/recipes`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create recipe');
  return d;
}

export async function updateRecipe(id, body) {
  const res = await fetch(`${API}/recipes/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update recipe');
  return d;
}

export async function deleteRecipe(id) {
  const res = await fetch(`${API}/recipes/${id}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete recipe');
  return d;
}

export async function uploadRecipePhoto(id, file) {
  const form = new FormData();
  form.append('photo', file);
  const tok = getToken();
  const res = await fetch(`${API}/recipes/${id}/photo`, {
    method: 'POST',
    headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    body: form,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to upload photo');
  return d;
}

export async function putRecipeIngredients(id, ingredients) {
  const res = await fetch(`${API}/recipes/${id}/ingredients`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ ingredients }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save ingredients');
  return d;
}

// Replace the sub-recipe (component) list for a recipe.
export async function putRecipeComponents(id, components) {
  const res = await fetch(`${API}/recipes/${id}/components`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ components }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save sub-recipes');
  return d;
}

export async function getSquareSkus() {
  const res = await fetch(`${API}/recipes/square-skus`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to load Square SKUs');
  return data;
}

export async function generateRecipeMenuDescription(id) {
  const res = await fetch(`${API}/recipes/${id}/menu-description`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to generate description');
  return data;
}

export async function uploadRecipeImages(id, files) {
  const fd = new FormData();
  for (const f of files) fd.append('images', f);
  const h = headers();
  delete h['Content-Type'];   // let the browser set the multipart boundary
  const res = await fetch(`${API}/recipes/${id}/images`, { method: 'POST', headers: h, body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to upload images');
  return data;
}

export async function updateRecipeImage(id, imageId, caption) {
  const res = await fetch(`${API}/recipes/${id}/images/${imageId}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify({ caption }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to save caption');
  return data;
}

export async function reorderRecipeImages(id, imageIds) {
  const res = await fetch(`${API}/recipes/${id}/images/order`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ imageIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to reorder');
  return data;
}

export async function deleteRecipeImage(id, imageId) {
  const res = await fetch(`${API}/recipes/${id}/images/${imageId}`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete image');
  return data;
}

export async function getRecipesCategories() {
  const res = await fetch(`${API}/recipes/meta/categories`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load categories');
  return d;
}

// ── Scheduling ────────────────────────────────────────────────────────────────
export async function getSchedulingSettings() {
  const res = await fetch(`${API}/scheduling/settings`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load scheduling settings');
  return d;
}

export async function updateSchedulingSettings(body) {
  const res = await fetch(`${API}/scheduling/settings`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save scheduling settings');
  return d;
}

export async function getSchedulingScoreboard(week) {
  const qs = week ? `?week=${week}` : '';
  const res = await fetch(`${API}/scheduling/scoreboard${qs}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load scoreboard');
  return d;
}

export async function getSchedulingCorrelation() {
  const res = await fetch(`${API}/scheduling/correlation`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load correlation');
  return d;
}

// ── Events & Musicians ────────────────────────────────────────────────────────
export async function getEvents(range) {
  const qs = range ? `?range=${range}` : '';
  const res = await fetch(`${API}/events${qs}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load events');
  return d;
}
export async function createEvent(body) {
  const res = await fetch(`${API}/events`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create event');
  return d;
}
export async function updateEvent(id, body) {
  const res = await fetch(`${API}/events/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update event');
  return d;
}
export async function deleteEvent(id) {
  const res = await fetch(`${API}/events/${id}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete event');
  return d;
}
export async function getMusicians() {
  const res = await fetch(`${API}/musicians`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load musicians');
  return d;
}
export async function createMusician(body) {
  const res = await fetch(`${API}/musicians`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create musician');
  return d;
}
export async function updateMusician(id, body) {
  const res = await fetch(`${API}/musicians/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update musician');
  return d;
}

// force=true confirms deletion of an act that still has upcoming events; without it
// the API returns 409 with the count so the user can be asked.
export async function deleteMusician(id, { force } = {}) {
  const res = await fetch(`${API}/musicians/${id}${force ? '?force=true' : ''}`,
    { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(d.error || 'Failed to delete'); e.detail = d; throw e; }
  return d;
}

export async function uploadEventImage(file) {
  const fd = new FormData();
  fd.append('image', file);
  const h = {};
  if (getToken()) h['Authorization'] = `Bearer ${getToken()}`;
  const res = await fetch(`${API}/events/upload-image`, { method: 'POST', headers: h, body: fd });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to upload image');
  return d;
}

export async function getAssignableUsers() {
  const res = await fetch(`${API}/events/assignable-users`, { headers: headers() });
  const d = await res.json().catch(() => ([])); return res.ok ? d : [];
}
export async function getEventTasks(eventId) {
  const res = await fetch(`${API}/events/${eventId}/tasks`, { headers: headers() });
  const d = await res.json().catch(() => ([])); return res.ok ? d : [];
}
export async function createEventTask(eventId, body) {
  const res = await fetch(`${API}/events/${eventId}/tasks`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}
export async function updateEventTask(taskId, body) {
  const res = await fetch(`${API}/events/tasks/${taskId}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}
export async function deleteEventTask(taskId) {
  const res = await fetch(`${API}/events/tasks/${taskId}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}

export async function getPromoTasks(eventId) {
  const res = await fetch(`${API}/events/${eventId}/promo-tasks`, { headers: headers() });
  const d = await res.json().catch(() => ([])); return res.ok ? d : [];
}
export async function createPromoTask(eventId, body) {
  const res = await fetch(`${API}/events/${eventId}/promo-tasks`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}
export async function updatePromoTask(taskId, body) {
  const res = await fetch(`${API}/events/promo-tasks/${taskId}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}
export async function deletePromoTask(taskId) {
  const res = await fetch(`${API}/events/promo-tasks/${taskId}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d;
}

// ── Promotion: contacts, templates, scheduled emails ──────────────────────────
async function pj(res) { const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Failed'); return d; }
export async function getContacts() { return pj(await fetch(`${API}/promo/contacts`, { headers: headers() })); }
export async function createContact(b) { return pj(await fetch(`${API}/promo/contacts`, { method: 'POST', headers: headers(), body: JSON.stringify(b) })); }
export async function updateContact(id, b) { return pj(await fetch(`${API}/promo/contacts/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(b) })); }
export async function deleteContact(id) { return pj(await fetch(`${API}/promo/contacts/${id}`, { method: 'DELETE', headers: headers() })); }
export async function getTemplates() { return pj(await fetch(`${API}/promo/templates`, { headers: headers() })); }
export async function createTemplate(b) { return pj(await fetch(`${API}/promo/templates`, { method: 'POST', headers: headers(), body: JSON.stringify(b) })); }
export async function updateTemplate(id, b) { return pj(await fetch(`${API}/promo/templates/${id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(b) })); }
export async function deleteTemplate(id) { return pj(await fetch(`${API}/promo/templates/${id}`, { method: 'DELETE', headers: headers() })); }
export async function getEventEmails(eventId) { return pj(await fetch(`${API}/events/${eventId}/emails`, { headers: headers() })); }
export async function createEventEmail(eventId, b) { return pj(await fetch(`${API}/events/${eventId}/emails`, { method: 'POST', headers: headers(), body: JSON.stringify(b) })); }
export async function deleteEventEmail(id) { return pj(await fetch(`${API}/events/emails/${id}`, { method: 'DELETE', headers: headers() })); }
export async function sendEventEmailNow(id) { return pj(await fetch(`${API}/events/emails/${id}/send-now`, { method: 'POST', headers: headers() })); }
export async function getPromoOverview() { return pj(await fetch(`${API}/promo/overview`, { headers: headers() })); }

// ---- Event distribution (Events → event detail → Distribution) ----
export async function getEventDistribution(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/distribution`, { headers: headers() }));
}
export async function announceEvent(eventId, channelKeys) {
  return pj(await fetch(`${API}/events/${eventId}/distribution/announce`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ channelKeys }),
  }));
}
export async function scheduleEventAnnounce(eventId, leadDays, channelKeys) {
  return pj(await fetch(`${API}/events/${eventId}/distribution/schedule`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ leadDays, channelKeys }),
  }));
}
export async function markEventChannelPost(postId, body) {
  return pj(await fetch(`${API}/events/distribution/${postId}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(body),
  }));
}
export async function setEventChannelEnabled(eventId, key, enabled) {
  return pj(await fetch(`${API}/events/${eventId}/distribution/channels/${encodeURIComponent(key)}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ enabled }),
  }));
}
// ── Event activity / audit log ───────────────────────────────────────────────────
export async function getEventActivity(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/activity`, { headers: headers() }));
}
export async function getCompanyActivity(params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return pj(await fetch(`${API}/events/activity/feed${qs ? `?${qs}` : ''}`, { headers: headers() }));
}

// ── Distribution channel config ──────────────────────────────────────────────────
export async function getChannelConfig() {
  return pj(await fetch(`${API}/events/distribution/channels`, { headers: headers() }));
}
export async function updateChannelConfig(key, patch) {
  return pj(await fetch(`${API}/events/distribution/channels/${encodeURIComponent(key)}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(patch),
  }));
}

// ── Promotion score ─────────────────────────────────────────────────────────────
export async function getPromoScore(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/promo-score`, { headers: headers() }));
}
export async function refreshPromoScore(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/promo-score/refresh`, { method: 'POST', headers: headers() }));
}

// ── Approval workflow ──────────────────────────────────────────────────────────
export async function submitEventForReview(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/submit`, { method: 'POST', headers: headers() }));
}
export async function approveEvent(eventId, notes) {
  return pj(await fetch(`${API}/events/${eventId}/approve`, { method: 'POST', headers: headers(), body: JSON.stringify({ notes }) }));
}
export async function requestEventChanges(eventId, notes) {
  return pj(await fetch(`${API}/events/${eventId}/request-changes`, { method: 'POST', headers: headers(), body: JSON.stringify({ notes }) }));
}
export async function publishEvent(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/publish`, { method: 'POST', headers: headers() }));
}
export async function withdrawEvent(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/withdraw`, { method: 'POST', headers: headers() }));
}
export async function verifyEventWithdrawn(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/withdraw-verify`, { headers: headers() }));
}

export async function getEventMessageContext(eventId) {
  return pj(await fetch(`${API}/events/${eventId}/message`, { headers: headers() }));
}
export async function sendEventMessage(eventId, body, to) {
  return pj(await fetch(`${API}/events/${eventId}/message`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ body, to }),
  }));
}

// ---- Website media library (Marketing → Website → Media) ----
export async function listMedia(params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString();
  const res = await fetch(`${API}/media${qs ? `?${qs}` : ''}`, { headers: headers() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load media');
  return res.json(); // { media, total }
}

/**
 * Grab a still from a video to use as its poster.
 *
 * Done in the browser because the server has no ffmpeg. Without a poster a
 * video is a black rectangle in the library grid. Seeks a little way in --
 * the very first frame of a phone clip is usually a blur or a lens cap.
 * Returns null on any failure; a missing poster is a cosmetic loss, not a
 * reason to block the upload.
 */
export function posterFromVideo(file, seekSeconds = 1) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const done = (result) => { URL.revokeObjectURL(url); resolve(result); };
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      // A clip shorter than the seek point still needs a frame.
      video.currentTime = Math.min(seekSeconds, Math.max(0, (video.duration || 0) / 2));
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => done(blob ? new File([blob], 'poster.jpg', { type: 'image/jpeg' }) : null),
          'image/jpeg', 0.8);
      } catch { done(null); }
    };
    video.onerror = () => done(null);
    video.src = url;
  });
}

/**
 * Upload one file to the media library.
 *
 * Uses XMLHttpRequest rather than fetch purely for `upload.onprogress`: fetch
 * still cannot report how much of a request body has been sent, and with a
 * 500MB ceiling a video can take minutes. Without a percentage the screen just
 * sits there and people re-click, which starts a second upload.
 *
 * @param {(pct:number)=>void} [onProgress] 0-100, or -1 when the browser
 *        cannot measure the total (progress bar should go indeterminate).
 */
export async function uploadMedia(file, fields = {}, onProgress) {
  const form = new FormData();
  form.append('file', file);
  if (file.type?.startsWith('video/')) {
    const poster = await posterFromVideo(file);
    if (poster) form.append('poster', poster);
  }
  for (const [k, v] of Object.entries(fields)) if (v != null && v !== '') form.append(k, v);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/media/upload`);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.upload.onprogress = (e) => {
      onProgress?.(e.lengthComputable ? Math.round((e.loaded / e.total) * 100) : -1);
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText || '{}'); } catch { /* non-JSON error page */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      reject(new Error(body.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Upload failed — check your connection'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send(form);
  });
}

export async function updateMedia(id, fields) {
  const res = await fetch(`${API}/media/${id}`, {
    method: 'PATCH',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Update failed');
  return res.json();
}

export async function deleteMedia(id) {
  const res = await fetch(`${API}/media/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Delete failed');
  return res.json();
}

// ---- Website page images (Marketing → Website Images) ----
export async function getPageImages() {
  const res = await fetch(`${API}/page-images`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load page images');
  return res.json(); // { catalog, assignments }
}
export async function setPageImage(slot, mediaId) {
  const res = await fetch(`${API}/page-images/${encodeURIComponent(slot)}`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_id: mediaId }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
  return res.json();
}
export async function clearPageImage(slot) {
  const res = await fetch(`${API}/page-images/${encodeURIComponent(slot)}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) throw new Error('Clear failed');
  return res.json();
}

// ---- Store hours (Marketing → Hours) ----
export async function getHours() {
  const res = await fetch(`${API}/hours`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load hours');
  return res.json(); // { locations: [{ id, name, venue, regular, specials }] }
}
export async function confirmHoursPublished(locationId, checks) {
  const res = await fetch(`${API}/hours/${locationId}/confirm-publish`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(checks),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not record confirmation');
  return res.json();
}

export async function saveHours(locationId, intervals) {
  const res = await fetch(`${API}/hours/${locationId}`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ intervals }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
  return res.json();
}
export async function saveVenueDetails(locationId, details) {
  const res = await fetch(`${API}/hours/${locationId}/details`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
  return res.json();
}

export async function addSpecialHours(locationId, body) {
  const res = await fetch(`${API}/hours/${locationId}/special`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Add failed');
  return res.json();
}
export async function deleteSpecialHours(id) {
  const res = await fetch(`${API}/hours/special/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) throw new Error('Delete failed');
  return res.json();
}
export async function pushHoursToGoogle(locationId) {
  const res = await fetch(`${API}/hours/${locationId}/push-google`, { method: 'POST', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Push to Google failed');
  return data;
}

export async function getWebsiteSettings() {
  const res = await fetch(`${API}/marketing/settings`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load website settings');
  return res.json();
}

export async function saveWebsiteSettings(patch) {
  const res = await fetch(`${API}/marketing/settings`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to save');
  return res.json();
}

export async function getReservationConfig() {
  const res = await fetch(`${API}/marketing/reservations`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load reservation config');
  return res.json(); // { venues: [{venue,name,configured,key_last4,api_base,slot_minutes,active}] }
}
export async function saveReservationConfig(venue, body) {
  const res = await fetch(`${API}/marketing/reservations/${encodeURIComponent(venue)}`, {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to save');
  return res.json();
}
export async function testReservationConfig(venue) {
  const res = await fetch(`${API}/marketing/reservations/${encodeURIComponent(venue)}/test`, {
    method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: '{}',
  });
  return res.json(); // { ok, message? }
}

export async function listMediaFolders() {
  const res = await fetch(`${API}/media/folders`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load folders');
  return res.json(); // { folders: [{folder, n, protected}] }
}

export async function addMediaFolder(name) {
  const res = await fetch(`${API}/media/folders`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not add folder');
  return res.json();
}

export async function removeMediaFolder(name, reassignTo = 'library') {
  const res = await fetch(`${API}/media/folders`, {
    method: 'DELETE',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, reassignTo }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not remove folder');
  return res.json();
}

export async function startWordpressImport() {
  const res = await fetch(`${API}/media/import/wordpress`, { method: 'POST', headers: headers() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Import failed to start');
  return res.json();
}

export async function getImportStatus() {
  const res = await fetch(`${API}/media/import/status`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to get import status');
  return res.json();
}

// ── The Crew ────────────────────────────────────────────────────────────────
// Staff profiles for the website's "meet the team" page. Open to every signed-in
// user: the endpoints decide what you may touch based on WHOSE profile it is,
// not on your role, so there is no role check to mirror here.

export async function getCrew(includeFormer = false) {
  const res = await fetch(`${API}/crew${includeFormer ? '?all=1' : ''}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load the crew');
  return data;
}

export async function getMyCrewProfile() {
  const res = await fetch(`${API}/crew/me`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load your profile');
  return data;
}

export async function saveMyCrewProfile(fields) {
  const res = await fetch(`${API}/crew/me`, { method: 'PUT', headers: headers(), body: JSON.stringify(fields) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save');
  return data;
}

export async function setMyCrewConsent(consent) {
  const res = await fetch(`${API}/crew/me/consent`, { method: 'POST', headers: headers(), body: JSON.stringify({ consent }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save');
  return data;
}

export async function uploadMyCrewPhoto(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API}/crew/me/photo`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` }, // no Content-Type — browser sets the boundary
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

// ── Product image ─────────────────────────────────────────────────────────────
// An image set here carries source:'local' on the server, which is what stops a
// Commerce7 re-import from replacing it.
export async function uploadProductImage(productId, file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API}/products/${productId}/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` }, // no Content-Type — browser sets the boundary
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

export async function removeProductImage(productId) {
  const res = await fetch(`${API}/products/${productId}/image`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not remove the image');
  return data;
}

export async function removeMyCrewPhoto() {
  const res = await fetch(`${API}/crew/me/photo`, { method: 'DELETE', headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not remove the photo');
  return data;
}

// Manager only — the UI hides these, the server enforces them.
export async function saveCrewProfile(squareId, fields) {
  const res = await fetch(`${API}/crew/${encodeURIComponent(squareId)}`, { method: 'PUT', headers: headers(), body: JSON.stringify(fields) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save');
  return data;
}

export async function approveCrewProfile(squareId, approved) {
  const res = await fetch(`${API}/crew/${encodeURIComponent(squareId)}/approve`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ approved }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not update approval');
  return data;
}

// ---- Reservations (read-only over ResOS) ---------------------------------
export async function getReservations({ from, to, venue } = {}) {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  if (venue) q.set('venue', venue);
  const res = await fetch(`${API}/reservations?${q}`, { headers: headers() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load reservations');
  return res.json(); // { from, to, venues, bookings, errors }
}

/**
 * Download the newsletter opt-ins as a CSV.
 *
 * Fetched rather than linked because the export needs the auth header, which a
 * plain <a href> can't carry — hence the object URL round-trip.
 */
export async function downloadOptIns({ from, to, venue } = {}) {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  if (venue) q.set('venue', venue);
  const res = await fetch(`${API}/reservations/opt-ins.csv?${q}`, { headers: headers() });
  if (!res.ok) throw new Error('Could not build the export');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `newsletter-opt-ins-${from || 'start'}-to-${to || 'end'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
export async function duplicateEvent(id) { return pj(await fetch(`${API}/events/${id}/duplicate`, { method: 'POST', headers: headers() })); }

// ---- Special Event Requests (Marketing → Event Requests) ------------------
// ── Private Events ───────────────────────────────────────────────────────────
export async function getPrivateEventCalendar(from, to) {
  const res = await fetch(`${API}/event-requests/calendar?from=${from}&to=${to}`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load calendar');
  return d;
}
// Emails the proposal. The timestamp is only stamped server-side if the mail went.
export async function sendEventProposal(id) {
  const res = await fetch(`${API}/event-requests/${id}/send-proposal`, {
    method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not send the proposal');
  return d;
}
// Renders the contract and emails it. The timestamp is only stamped server-side if
// the mail actually went, so a failure here leaves the booking needing us.
export async function sendEventContract(id) {
  const res = await fetch(`${API}/event-requests/${id}/send-contract`, {
    method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not send the contract');
  return d;
}
// Records OUR signature against the same frozen text the customer agreed to.
export async function countersignEventContract(id) {
  const res = await fetch(`${API}/event-requests/${id}/countersign`, {
    method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not counter-sign');
  return d;
}
export async function getSpecialRequests(id) {
  const res = await fetch(`${API}/event-requests/${id}/special-requests`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load special requests');
  return d;
}
export async function addSpecialRequest(id, body) {
  const res = await fetch(`${API}/event-requests/${id}/special-requests`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ body }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not add it');
  return d;
}
// Approve, modify or reject. Only approved and modified reach the contract.
export async function decideSpecialRequest(sid, patch) {
  const res = await fetch(`${API}/event-requests/special-requests/${sid}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(patch) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not record that decision');
  return d;
}
export async function saveStaffNotes(id, staff_notes) {
  const res = await fetch(`${API}/event-requests/${id}/staff-notes`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ staff_notes }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not save the notes');
  return d;
}
export async function saveEventOverrides(id, overrides) {
  const res = await fetch(`${API}/event-requests/${id}/overrides`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(overrides) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not save the changes');
  return d;
}
export async function getApprovalState(id) {
  const res = await fetch(`${API}/event-requests/${id}/approval`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to check');
  return d;
}
export async function getEventJournal(id) {
  const res = await fetch(`${API}/event-requests/${id}/journal`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load the journal');
  return d;
}
export async function markResosBooked(id, reference, booked = true) {
  const res = await fetch(`${API}/event-requests/${id}/resos`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ booked, reference }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not record that');
  return d;
}
export async function getNotifySettings() {
  const res = await fetch(`${API}/event-requests/notify-settings`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load settings');
  return d;
}
export async function saveNotifySettings(chosen) {
  const res = await fetch(`${API}/event-requests/notify-settings`, {
    method: 'PUT', headers: headers(), body: JSON.stringify({ chosen }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not save settings');
  return d;
}
// The board: every live booking, what it still owes, whose move it is.
export async function getPrivateEventBoard() {
  const res = await fetch(`${API}/event-requests/board`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load the board');
  return d;
}
export async function getEventTerms() {
  const res = await fetch(`${API}/event-requests/terms`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load terms');
  return d;
}
export async function createEventTerm(body) {
  const res = await fetch(`${API}/event-requests/terms`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create terms');
  return d;
}
export async function updateEventTerm(id, body) {
  const res = await fetch(`${API}/event-requests/terms/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update terms');
  return d;
}
// Copies a row so a new band or venue starts from one that already works. The copy
// comes back inactive, so it cannot affect a quote until it is switched on.
export async function duplicateEventTerm(id) {
  const res = await fetch(`${API}/event-requests/terms/${id}/duplicate`, {
    method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Could not copy these terms');
  return d;
}
// Deactivates rather than deletes — a quote already given points back at the row to
// explain itself.
export async function deleteEventTerm(id) {
  const res = await fetch(`${API}/event-requests/terms/${id}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to remove terms');
  return d;
}
// Try a hypothetical booking without saving it.
export async function previewEventTerms(body) {
  const res = await fetch(`${API}/event-requests/terms/preview`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Preview failed');
  return d;
}
export async function evaluateEventRequest(id) {
  const res = await fetch(`${API}/event-requests/${id}/evaluate`, { method: 'POST', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Evaluation failed');
  return d;
}

export async function getContractSections() {
  const res = await fetch(`${API}/event-requests/contract-sections`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load contract sections');
  return d;
}
export async function createContractSection(body) {
  const res = await fetch(`${API}/event-requests/contract-sections`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create section');
  return d;
}
export async function updateContractSection(id, body) {
  const res = await fetch(`${API}/event-requests/contract-sections/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update section');
  return d;
}
export async function deleteContractSection(id) {
  const res = await fetch(`${API}/event-requests/contract-sections/${id}`, {
    method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete section');
  return d;
}

export async function getSetupTasks() {
  const res = await fetch(`${API}/event-requests/setup-tasks`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load setup steps');
  return d;
}
export async function createSetupTask(body) {
  const res = await fetch(`${API}/event-requests/setup-tasks`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to create step');
  return d;
}
export async function updateSetupTask(id, body) {
  const res = await fetch(`${API}/event-requests/setup-tasks/${id}`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to update step');
  return d;
}
export async function deleteSetupTask(id) {
  const res = await fetch(`${API}/event-requests/setup-tasks/${id}`, { method: 'DELETE', headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete step');
  return d;
}
export async function getRunSheet(id) {
  const res = await fetch(`${API}/event-requests/${id}/run-sheet`, { headers: headers() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to load run sheet');
  return d;
}

export async function getEventRequests(status, sort, stage) {
  const p = new URLSearchParams();
  if (stage) p.set('stage', stage);
  else if (status) p.set('status', status);
  if (sort) p.set('sort', sort);
  const q = p.toString() ? `?${p}` : '';
  const res = await fetch(`${API}/event-requests${q}`, { headers: headers() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load requests');
  return res.json();
}
export async function updateEventRequest(id, patch) {
  const res = await fetch(`${API}/event-requests/${id}`, {
    method: 'PATCH', headers: headers(), body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not update');
  return res.json();
}
export async function getEventRequestSettings() {
  const res = await fetch(`${API}/event-requests/settings`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load settings');
  return res.json();
}
export async function saveEventRequestSettings(body) {
  const res = await fetch(`${API}/event-requests/settings`, {
    method: 'PUT', headers: headers(), body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Could not save');
  return res.json();
}

/* ---- wine-club testimonials (Marketing → Website → Testimonials) ---- */

export async function getTestimonials() {
  const res = await fetch(`${API}/marketing/testimonials`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load testimonials');
  return (await res.json()).testimonials || [];
}

export async function createTestimonial(body) {
  const res = await fetch(`${API}/marketing/testimonials`, {
    method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to add testimonial');
  return d.testimonial;
}

export async function updateTestimonial(id, body) {
  const res = await fetch(`${API}/marketing/testimonials/${id}`, {
    method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save testimonial');
  return d.testimonial;
}

export async function deleteTestimonial(id) {
  const res = await fetch(`${API}/marketing/testimonials/${id}`, {
    method: 'DELETE', headers: headers(),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to delete testimonial');
  return d;
}

// ---- Talent self-service (Events -> Talent) ----
export async function sendTalentLink(musicianId, channel) {
  return pj(await fetch(`${API}/talent/${musicianId}/link`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ channel }),
  }));
}
export async function getTalentLinkStatus() { return pj(await fetch(`${API}/talent/link-status`, { headers: headers() })); }
export async function getTalentSubmissions() { return pj(await fetch(`${API}/talent/submissions`, { headers: headers() })); }
export async function applyTalentSubmission(id, fields) {
  return pj(await fetch(`${API}/talent/submissions/${id}/apply`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ fields }),
  }));
}
export async function rejectTalentSubmission(id, notes) {
  return pj(await fetch(`${API}/talent/submissions/${id}/reject`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ notes }),
  }));
}
export async function getTalentTerms(musicianId) { return pj(await fetch(`${API}/talent/${musicianId}/terms`, { headers: headers() })); }
export async function getTermsCoverage() { return pj(await fetch(`${API}/talent/terms-coverage`, { headers: headers() })); }

/* ---- home page popup (Marketing → Website → Home Popup) ---- */

export async function getHomePopup() {
  const res = await fetch(`${API}/marketing/popup`, { headers: headers() });
  if (!res.ok) throw new Error('Failed to load the popup');
  return (await res.json()).popup;
}

export async function saveHomePopup(popup) {
  const res = await fetch(`${API}/marketing/popup`, {
    method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ popup }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed to save the popup');
  return d.popup;
}
