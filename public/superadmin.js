let saToken = localStorage.getItem('hisab_sa_token') || null;
const SA_INACTIVITY_MS = 30 * 60 * 1000;
let saInactivityTimer = null;

function resetSaTimer() {
  if (saInactivityTimer) clearTimeout(saInactivityTimer);
  if (!saToken) return;
  saInactivityTimer = setTimeout(() => {
    saSignOut('Logged out due to 30 minutes of inactivity.');
  }, SA_INACTIVITY_MS);
}

['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach((evt) => {
  window.addEventListener(evt, resetSaTimer, { passive: true });
});

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function saApi(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (saToken) headers.Authorization = `Bearer ${saToken}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      saSignOut();
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function saSignOut() {
  saToken = null;
  localStorage.removeItem('hisab_sa_token');
  document.getElementById('sa-app').classList.add('hidden');
  document.getElementById('sa-auth').classList.remove('hidden');
}

async function loadSuperAdminDashboard() {
  if (!saToken) return;
  try {
    const data = await saApi('/v1/superadmin/overview');
    document.getElementById('sa-auth').classList.add('hidden');
    document.getElementById('sa-app').classList.remove('hidden');

    const regularUsers = data.users.filter((u) => !u.is_super_admin);
    document.getElementById('sa-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Company Systems</div><div class="kpi-value">${data.organizations.length}</div></div>
      <div class="kpi-card accent-azure"><div class="kpi-label">Provisioned Users</div><div class="kpi-value">${regularUsers.length}</div></div>
      <div class="kpi-card accent-green"><div class="kpi-label">Active Assignments</div><div class="kpi-value">${data.memberships.length}</div></div>
    `;

    const orgOpts = data.organizations.map((o) => `<option value="${o.id}">${o.name} (PAN: ${o.pan})</option>`).join('');
    document.getElementById('u-org').innerHTML = orgOpts;
    document.getElementById('assign-org').innerHTML = orgOpts;
    const taxTargetEl = document.getElementById('tax-target');
    if (taxTargetEl) {
      taxTargetEl.innerHTML = `<option value="all">All Companies (Country-wide)</option>` + orgOpts;
    }
    document.getElementById('assign-user').innerHTML = regularUsers
      .map((u) => `<option value="${u.id}">${u.name} (${u.email})</option>`)
      .join('');

    document.getElementById('sa-orgs-tbody').innerHTML = data.organizations
      .map((o) => `
        <tr>
          <td>#${o.id}</td>
          <td><strong>${o.name}</strong><div style="font-size:11.5px;color:var(--text-muted);">${o.business_type} &middot; ${o.address}</div></td>
          <td>${o.pan}</td>
          <td><span class="pill pill-royal">${o.db_file || 'company_' + o.id + '.db'}</span></td>
          <td>${o.ebilling_enabled ? '<span class="badge badge-ok">Enabled</span>' : '<span class="badge badge-draft">Off</span>'}</td>
        </tr>
      `)
      .join('');

    document.getElementById('sa-members-tbody').innerHTML = data.memberships
      .map((m) => `
        <tr>
          <td><strong>${m.org_name}</strong></td>
          <td>${m.user_name}<div style="font-size:11.5px;color:var(--text-muted);">${m.user_email}</div></td>
          <td><span class="pill pill-muted">${m.role.toUpperCase()}</span></td>
          <td class="actions-cell">
            <button class="btn btn-sm btn-outline" onclick='openEditUserModal(${JSON.stringify(m)})'>Edit / Reset Password</button>
            <button class="btn btn-sm btn-danger" onclick="revokeAccess(${m.org_id}, ${m.user_id})">Revoke</button>
          </td>
        </tr>
      `)
      .join('');

    const taxData = await saApi('/v1/superadmin/tax-settings?orgId=all');
    document.getElementById('sa-tax-tbody').innerHTML = (taxData.settings || [])
      .map((s) => `
        <tr>
          <td><strong>${s.effective_from}</strong></td>
          <td><code>${s.key}</code></td>
          <td><span class="pill pill-royal">${s.value}</span></td>
          <td>${s.description}</td>
        </tr>
      `)
      .join('');
  } catch {
    saSignOut();
  }
}

window.openEditUserModal = (m) => {
  document.getElementById('edit-u-id').value = m.user_id;
  document.getElementById('edit-org-id').value = m.org_id;
  document.getElementById('edit-u-name').value = m.user_name;
  document.getElementById('edit-u-email').value = m.user_email;
  document.getElementById('edit-u-role').value = m.role;
  document.getElementById('edit-u-pass').value = '';
  document.getElementById('sa-modal-backdrop').classList.remove('hidden');
};

window.closeSaModal = () => {
  document.getElementById('sa-modal-backdrop').classList.add('hidden');
};

window.revokeAccess = async (orgId, userId) => {
  try {
    await saApi('/v1/superadmin/assign', {
      method: 'DELETE',
      body: JSON.stringify({ orgId, userId }),
    });
    toast('Access revoked', 'success');
    loadSuperAdminDashboard();
  } catch (e) {
    toast(e.message, 'error');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('sa-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('sa-login-error');
    errEl.classList.add('hidden');
    try {
      const res = await fetch('/v1/superadmin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: document.getElementById('sa-email').value.trim(),
          password: document.getElementById('sa-password').value,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      saToken = data.token;
      localStorage.setItem('hisab_sa_token', saToken);
      loadSuperAdminDashboard();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('sa-signout').addEventListener('click', saSignOut);

  document.getElementById('sa-create-org-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await saApi('/v1/superadmin/organizations', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('org-name').value.trim(),
          pan: document.getElementById('org-pan').value.trim(),
          businessType: document.getElementById('org-btype').value,
          address: document.getElementById('org-addr').value.trim(),
          ebillingEnabled: document.getElementById('org-ebilling').value === '1',
          ownerName: document.getElementById('org-owner-name').value.trim(),
          ownerEmail: document.getElementById('org-owner-email').value.trim(),
          ownerPassword: document.getElementById('org-owner-pass').value,
        }),
      });
      toast(`Provisioned "${res.organization.name}"!`, 'success');
      e.target.reset();
      loadSuperAdminDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('sa-create-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await saApi('/v1/superadmin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('u-name').value.trim(),
          email: document.getElementById('u-email').value.trim(),
          password: document.getElementById('u-pass').value,
          orgId: Number(document.getElementById('u-org').value),
          role: document.getElementById('u-role').value,
        }),
      });
      toast(`Created user ${res.user.email} and assigned access!`, 'success');
      e.target.reset();
      loadSuperAdminDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('btn-assign-existing').addEventListener('click', async () => {
    try {
      await saApi('/v1/superadmin/assign', {
        method: 'POST',
        body: JSON.stringify({
          userId: Number(document.getElementById('assign-user').value),
          orgId: Number(document.getElementById('assign-org').value),
          role: document.getElementById('assign-role').value,
        }),
      });
      toast('Company system assigned to user!', 'success');
      loadSuperAdminDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('sa-modal-close').addEventListener('click', closeSaModal);
  document.getElementById('sa-modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'sa-modal-backdrop') closeSaModal();
  });

  document.getElementById('sa-edit-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await saApi('/v1/superadmin/users', {
        method: 'PUT',
        body: JSON.stringify({
          userId: Number(document.getElementById('edit-u-id').value),
          orgId: Number(document.getElementById('edit-org-id').value),
          name: document.getElementById('edit-u-name').value.trim(),
          email: document.getElementById('edit-u-email').value.trim(),
          role: document.getElementById('edit-u-role').value,
          newPassword: document.getElementById('edit-u-pass').value,
        }),
      });
      closeSaModal();
      toast('User updated & password reset applied!', 'success');
      loadSuperAdminDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('sa-tax-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await saApi('/v1/superadmin/tax-settings', {
        method: 'POST',
        body: JSON.stringify({
          key: document.getElementById('tax-key').value,
          value: document.getElementById('tax-value').value.trim(),
          effectiveFrom: document.getElementById('tax-effective').value,
          targetOrgId: document.getElementById('tax-target').value,
          description: document.getElementById('tax-desc').value.trim(),
        }),
      });
      toast(`Tax setting updated (${res.appliedTo})!`, 'success');
      document.getElementById('tax-value').value = '';
      document.getElementById('tax-desc').value = '';
      loadSuperAdminDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  loadSuperAdminDashboard();
});
