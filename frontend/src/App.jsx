import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDate(isoString) {
  if (!isoString) return ''
  return new Date(isoString).toLocaleString()
}

function getFileIcon(mime) {
  if (!mime) return '📄'
  if (mime === 'application/pdf') return '📕'
  if (mime.startsWith('image/')) return '🖼️'
  if (mime.startsWith('text/')) return '📝'
  return '📄'
}

const ACTION_LABELS = {
  REGISTER: 'Account registered',
  LOGIN: 'Signed in',
  LOGOUT: 'Signed out',
  UPLOAD: 'Document uploaded',
  SHARE: 'Access shared',
  SHARE_UPDATE: 'Permission updated',
  VIEW: 'Viewed',
  DOWNLOAD: 'Downloaded',
  REVOKE: 'Access revoked',
  DELETE: 'Document deleted',
}

const VIEW_TITLES = {
  dashboard: 'Dashboard',
  owned: 'My Documents',
  shared: 'Shared With Me',
  audit: 'Audit Log',
  security: 'Security & Guarantees',
}

function App() {
  const [initializing, setInitializing] = useState(true)
  const [user, setUser] = useState(null)

  // Auth form state
  const [isLogin, setIsLogin] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authBanner, setAuthBanner] = useState(null)
  const [loading, setLoading] = useState(false)

  // Workspace navigation & mobile drawer
  const [activeView, setActiveView] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const topUploadInputRef = useRef(null)

  // Workspace data
  const [statusBanner, setStatusBanner] = useState(null)
  const [documents, setDocuments] = useState([])
  const [sharedDocuments, setSharedDocuments] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [chainValid, setChainValid] = useState(true)
  const [auditActionFilter, setAuditActionFilter] = useState('')
  const [auditSearch, setAuditSearch] = useState('')
  const [appliedAuditSearch, setAppliedAuditSearch] = useState('')
  const [dataLoading, setDataLoading] = useState(false)
  const [uploading, setUploading] = useState(false)

  // Share modal state
  const [shareDoc, setShareDoc] = useState(null)
  const [sharesList, setSharesList] = useState([])
  const [sharesLoading, setSharesLoading] = useState(false)
  const [shareEmail, setShareEmail] = useState('')
  const [sharePermission, setSharePermission] = useState('view')
  const [shareBanner, setShareBanner] = useState(null)
  const [shareSubmitting, setShareSubmitting] = useState(false)

  // Document viewer modal state
  const [viewerDoc, setViewerDoc] = useState(null)
  const [viewerContent, setViewerContent] = useState(null)
  const [viewerLoading, setViewerLoading] = useState(false)
  const [viewerError, setViewerError] = useState('')

  // Per-document audit modal state
  const [docAuditTarget, setDocAuditTarget] = useState(null)
  const [docAuditLogs, setDocAuditLogs] = useState([])
  const [docAuditLoading, setDocAuditLoading] = useState(false)

  const getCsrfToken = async () => {
    const response = await fetch('/api/auth/csrf', {
      credentials: 'include',
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error('Unable to get security token')
    }
    return data.csrf_token
  }

  const fetchOwnedDocuments = useCallback(async () => {
    const response = await fetch('/api/documents/', {
      credentials: 'include',
      cache: 'no-store',
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error(data.error || 'Failed to load documents')
    }
    setDocuments(data.documents || [])
  }, [])

  const fetchSharedDocuments = useCallback(async () => {
    const response = await fetch('/api/documents/shared', {
      credentials: 'include',
      cache: 'no-store',
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error(data.error || 'Failed to load shared documents')
    }
    setSharedDocuments(data.shared_documents || [])
  }, [])

  const fetchAuditLogs = useCallback(async (actionFilter = '') => {
    const params = new URLSearchParams()
    if (actionFilter) params.set('action', actionFilter)
    const query = params.toString() ? `?${params.toString()}` : ''
    const response = await fetch(`/api/audit/${query}`, {
      credentials: 'include',
      cache: 'no-store',
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error(data.error || 'Failed to load audit trail')
    }
    setAuditLogs(data.audit_logs || [])
    setChainValid(Boolean(data.chain_valid))
  }, [])

  const loadDashboardData = useCallback(
    async (actionFilter = auditActionFilter) => {
      setDataLoading(true)
      try {
        await Promise.all([
          fetchOwnedDocuments(),
          fetchSharedDocuments(),
          fetchAuditLogs(actionFilter),
        ])
      } catch (error) {
        setStatusBanner({ type: 'error', text: error.message })
      } finally {
        setDataLoading(false)
      }
    },
    [auditActionFilter, fetchAuditLogs, fetchOwnedDocuments, fetchSharedDocuments],
  )

  useEffect(() => {
    let active = true
    const restoreSession = async () => {
      try {
        const response = await fetch('/api/auth/me', {
          credentials: 'include',
          cache: 'no-store',
        })
        if (response.ok) {
          const data = await response.json()
          if (active && data.user) {
            setUser(data.user)
            await loadDashboardData('')
          }
        }
      } catch {
        // Not logged in
      } finally {
        if (active) setInitializing(false)
      }
    }
    restoreSession()
    return () => {
      active = false
    }
  }, [loadDashboardData])

  const filteredAuditLogs = useMemo(() => {
    const term = appliedAuditSearch.trim().toLowerCase()
    if (!term) return auditLogs
    return auditLogs.filter((entry) => {
      const hay = [
        entry.actor_username,
        entry.actor_email,
        entry.action,
        ACTION_LABELS[entry.action],
        entry.document_name,
        entry.details,
        entry.entry_hash,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(term)
    })
  }, [appliedAuditSearch, auditLogs])

  const closeViewer = () => {
    if (viewerContent?.blobUrl) {
      URL.revokeObjectURL(viewerContent.blobUrl)
    }
    setViewerDoc(null)
    setViewerContent(null)
    setViewerError('')
  }

  const navigateTo = (view) => {
    setActiveView(view)
    setSidebarOpen(false)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setAuthBanner(null)
    setLoading(true)

    try {
      const csrfToken = await getCsrfToken()
      const endpoint = isLogin ? '/api/auth/login' : '/api/auth/register'
      const body = isLogin
        ? { email, password }
        : { username, email, password }

      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken,
        },
        body: JSON.stringify(body),
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Authentication failed')
      }

      if (isLogin) {
        setUser(data.user)
        setActiveView('dashboard')
        setStatusBanner(null)
        await loadDashboardData('')
      } else {
        setAuthBanner({
          type: 'success',
          text: 'Account created successfully! Please sign in.',
        })
        setIsLogin(true)
        setUsername('')
        setPassword('')
      }
    } catch (error) {
      setAuthBanner({
        type: 'error',
        text: error.message || 'Unable to connect to server',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleLogout = async () => {
    setLoading(true)
    try {
      const csrfToken = await getCsrfToken()
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRFToken': csrfToken },
      })
    } finally {
      closeViewer()
      setUser(null)
      setEmail('')
      setPassword('')
      setDocuments([])
      setSharedDocuments([])
      setAuditLogs([])
      setStatusBanner(null)
      setLoading(false)
    }
  }

  const handleUpload = async (event) => {
    const file = event.target.files[0]
    if (!file) return

    setUploading(true)
    setStatusBanner(null)

    try {
      const csrfToken = await getCsrfToken()
      const formData = new FormData()
      formData.append('file', file)

      const response = await fetch('/api/documents/', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRFToken': csrfToken },
        body: formData,
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Document upload failed')
      }

      setStatusBanner({
        type: 'success',
        text: `Uploaded "${data.document.filename}" privately to your vault.`,
      })
      setActiveView('owned')
      await Promise.all([fetchOwnedDocuments(), fetchAuditLogs(auditActionFilter)])
    } catch (error) {
      setStatusBanner({ type: 'error', text: error.message })
    } finally {
      setUploading(false)
      event.target.value = ''
    }
  }

  const handleDeleteDocument = async (doc) => {
    if (!window.confirm(`Delete "${doc.filename}"? All active shares will be revoked immediately.`)) {
      return
    }
    setStatusBanner(null)
    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(`/api/documents/${doc.id}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'X-CSRFToken': csrfToken },
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete document')
      }
      setStatusBanner({
        type: 'success',
        text: `Deleted "${doc.filename}" and revoked all shared access.`,
      })
      await Promise.all([fetchOwnedDocuments(), fetchAuditLogs(auditActionFilter)])
    } catch (error) {
      setStatusBanner({ type: 'error', text: error.message })
    }
  }

  const openViewer = async (doc, permission = 'download') => {
    setViewerDoc({ ...doc, permission })
    setViewerContent(null)
    setViewerError('')
    setViewerLoading(true)

    try {
      const response = await fetch(`/api/documents/${doc.id}/view`, {
        credentials: 'include',
        cache: 'no-store',
      })
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        throw new Error(errData.error || 'Access denied or revoked')
      }
      const contentType = response.headers.get('Content-Type') || doc.file_type
      if (contentType.startsWith('text/')) {
        const text = await response.text()
        setViewerContent({ kind: 'text', text })
      } else {
        const blob = await response.blob()
        const blobUrl = URL.createObjectURL(blob)
        setViewerContent({
          kind: contentType.startsWith('image/') ? 'image' : 'pdf',
          blobUrl,
        })
      }
      await fetchAuditLogs(auditActionFilter)
    } catch (error) {
      setViewerError(error.message)
      await fetchSharedDocuments().catch(() => {})
    } finally {
      setViewerLoading(false)
    }
  }

  const handleDownloadFile = async (doc, isShared = false) => {
    setStatusBanner(null)
    const url = isShared
      ? `/api/documents/${doc.id}/shared-download`
      : `/api/documents/${doc.id}/download`

    try {
      const response = await fetch(url, {
        credentials: 'include',
        cache: 'no-store',
      })
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        throw new Error(errData.error || 'Download failed or permission denied')
      }
      const blob = await response.blob()
      const blobUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = doc.filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(blobUrl)
      await fetchAuditLogs(auditActionFilter)
    } catch (error) {
      setStatusBanner({ type: 'error', text: error.message })
      await fetchSharedDocuments().catch(() => {})
    }
  }

  const fetchDocumentShares = async (docId) => {
    setSharesLoading(true)
    try {
      const response = await fetch(`/api/documents/${docId}/shares`, {
        credentials: 'include',
        cache: 'no-store',
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Unable to load shares')
      }
      setSharesList(data.shares || [])
    } catch (error) {
      setShareBanner({ type: 'error', text: error.message })
    } finally {
      setSharesLoading(false)
    }
  }

  const openShareModal = async (doc) => {
    setShareDoc(doc)
    setShareEmail('')
    setSharePermission('view')
    setShareBanner(null)
    await fetchDocumentShares(doc.id)
  }

  const handleGrantShare = async (event) => {
    event.preventDefault()
    if (!shareDoc) return
    setShareSubmitting(true)
    setShareBanner(null)

    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(`/api/documents/${shareDoc.id}/share`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken,
        },
        body: JSON.stringify({
          email: shareEmail,
          permission: sharePermission,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to share document')
      }
      setShareBanner({
        type: 'success',
        text: `Shared with ${data.share.shared_with} (${data.share.permission}).`,
      })
      setShareEmail('')
      await Promise.all([
        fetchDocumentShares(shareDoc.id),
        fetchOwnedDocuments(),
        fetchAuditLogs(auditActionFilter),
      ])
    } catch (error) {
      setShareBanner({ type: 'error', text: error.message })
    } finally {
      setShareSubmitting(false)
    }
  }

  const handleChangeSharePermission = async (shareId, newPermission) => {
    if (!shareDoc) return
    setShareBanner(null)
    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(`/api/documents/${shareDoc.id}/shares/${shareId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken,
        },
        body: JSON.stringify({ permission: newPermission }),
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update permission')
      }
      setShareBanner({ type: 'success', text: 'Permission updated.' })
      await Promise.all([
        fetchDocumentShares(shareDoc.id),
        fetchAuditLogs(auditActionFilter),
      ])
    } catch (error) {
      setShareBanner({ type: 'error', text: error.message })
    }
  }

  const handleRevokeShare = async (share) => {
    if (!shareDoc) return
    setShareBanner(null)
    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(
        `/api/documents/${shareDoc.id}/revoke/${share.id}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-CSRFToken': csrfToken },
        },
      )
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to revoke access')
      }
      setShareBanner({
        type: 'success',
        text: `Revoked access for ${share.shared_with} immediately.`,
      })
      await Promise.all([
        fetchDocumentShares(shareDoc.id),
        fetchOwnedDocuments(),
        fetchAuditLogs(auditActionFilter),
      ])
    } catch (error) {
      setShareBanner({ type: 'error', text: error.message })
    }
  }

  const openDocumentAudit = async (doc) => {
    setDocAuditTarget(doc)
    setDocAuditLogs([])
    setDocAuditLoading(true)
    try {
      const response = await fetch(`/api/documents/${doc.id}/audit`, {
        credentials: 'include',
        cache: 'no-store',
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Unable to load document audit log')
      }
      setDocAuditLogs(data.audit_logs || [])
    } catch (error) {
      setStatusBanner({ type: 'error', text: error.message })
      setDocAuditTarget(null)
    } finally {
      setDocAuditLoading(false)
    }
  }

  const handleApplyAuditFilter = async (event) => {
    event.preventDefault()
    setAppliedAuditSearch(auditSearch)
    try {
      await fetchAuditLogs(auditActionFilter)
    } catch (error) {
      setStatusBanner({ type: 'error', text: error.message })
    }
  }

  const handleExportAuditCsv = () => {
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`
    const headers = ['ID', 'Timestamp', 'Actor', 'Email', 'Action', 'Document', 'Details', 'Previous Hash', 'Entry Hash']
    const rows = filteredAuditLogs.map((entry) => [
      entry.id,
      entry.timestamp,
      entry.actor_username,
      entry.actor_email,
      entry.action,
      entry.document_name ? `${entry.document_name} (#${entry.document_id})` : '-',
      entry.details,
      entry.previous_hash,
      entry.entry_hash,
    ])
    const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `trustvault-audit-log-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  if (initializing) {
    return (
      <div className="app-container">
        <header className="navbar">
          <div className="brand">
            <div className="brand-icon">T</div>
            <span>TrustVault</span>
          </div>
        </header>
        <div className="empty-state">Checking secure session...</div>
      </div>
    )
  }

  if (user) {
    return (
      <div className="workspace-shell">
        {sidebarOpen && (
          <div
            className="sidebar-overlay"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div>
            <div className="sidebar-brand">
              <div className="sidebar-logo" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 2l7 4v6c0 5-3.5 9.3-7 10-3.5-.7-7-5-7-10V6l7-4z" />
                  <circle cx="12" cy="11" r="2" />
                  <path d="M12 13v3" />
                </svg>
              </div>
              <div>
                <div className="sidebar-brand-title">TrustVault</div>
                <div className="sidebar-brand-sub">Secure document workspace</div>
              </div>
            </div>

            <nav className="sidebar-nav">
              <div>
                <div className="sidebar-section-label">Workspace</div>
                <div className="sidebar-menu">
                  <button
                    type="button"
                    className={`sidebar-link ${activeView === 'dashboard' ? 'active' : ''}`}
                    onClick={() => navigateTo('dashboard')}
                  >
                    <span className="sidebar-link-left">🏠 Dashboard</span>
                  </button>
                  <button
                    type="button"
                    className={`sidebar-link ${activeView === 'owned' ? 'active' : ''}`}
                    onClick={() => navigateTo('owned')}
                  >
                    <span className="sidebar-link-left">📄 My Documents</span>
                    <span className="sidebar-count">{documents.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`sidebar-link ${activeView === 'shared' ? 'active' : ''}`}
                    onClick={() => navigateTo('shared')}
                  >
                    <span className="sidebar-link-left">👥 Shared With Me</span>
                    <span className="sidebar-count">{sharedDocuments.length}</span>
                  </button>
                </div>
              </div>

              <div>
                <div className="sidebar-section-label">Security</div>
                <div className="sidebar-menu">
                  <button
                    type="button"
                    className={`sidebar-link ${activeView === 'audit' ? 'active' : ''}`}
                    onClick={() => navigateTo('audit')}
                  >
                    <span className="sidebar-link-left">📋 Audit Log</span>
                    <span className="sidebar-count">{auditLogs.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`sidebar-link ${activeView === 'security' ? 'active' : ''}`}
                    onClick={() => navigateTo('security')}
                  >
                    <span className="sidebar-link-left">🛡️ Access &amp; Security</span>
                  </button>
                </div>
              </div>
            </nav>
          </div>

          <div className="sidebar-footer-card">
            <strong>Private by default</strong>
            <p>
              Documents stay private until you share them. Every view, download,
              and revocation is checked on the server.
            </p>
          </div>
        </aside>

        <div className="workspace-body">
          <header className="topbar">
            <div className="topbar-left">
              <button
                type="button"
                className="mobile-menu-btn"
                onClick={() => setSidebarOpen(!sidebarOpen)}
              >
                ☰ Menu
              </button>
              <span className="topbar-title">{VIEW_TITLES[activeView]}</span>
            </div>

            <div className="topbar-right">
              <input
                ref={topUploadInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.txt"
                onChange={handleUpload}
                disabled={uploading}
                hidden
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => topUploadInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? 'Uploading...' : '↑ Upload'}
              </button>

              <span className="user-chip" title={user.email}>
                <span className="online-dot" />
                <span>{user.username}</span>
                {user.role === 'admin' && (
                  <span className="role-badge">Admin</span>
                )}
              </span>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleLogout}
                disabled={loading}
              >
                Log out
              </button>
            </div>
          </header>

          <main className="workspace-content">
            {statusBanner && (
              <div
                className={`banner ${
                  statusBanner.type === 'error' ? 'banner-error' : 'banner-success'
                }`}
                role="status"
              >
                {statusBanner.text}
              </div>
            )}

            {/* DASHBOARD VIEW */}
            {activeView === 'dashboard' && (
              <>
                <div className="page-intro" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <h1>Welcome back, {user.username}</h1>
                    <p>
                      Signed in as {user.email}. All authorization checks and hash-linked audit logs run on the server.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => loadDashboardData(auditActionFilter)}
                    disabled={dataLoading}
                  >
                    {dataLoading ? 'Refreshing...' : '↻ Refresh'}
                  </button>
                </div>

                <div className="stats-grid">
                  <div className="stat-card" onClick={() => navigateTo('owned')}>
                    <div>
                      <div className="stat-label">My Documents</div>
                      <div className="stat-value">{documents.length}</div>
                    </div>
                    <span className="stat-icon">📁</span>
                  </div>
                  <div className="stat-card" onClick={() => navigateTo('shared')}>
                    <div>
                      <div className="stat-label">Shared With Me</div>
                      <div className="stat-value">{sharedDocuments.length}</div>
                    </div>
                    <span className="stat-icon">🤝</span>
                  </div>
                  <div className="stat-card" onClick={() => navigateTo('audit')}>
                    <div>
                      <div className="stat-label">Audit Events</div>
                      <div className="stat-value">{auditLogs.length}</div>
                    </div>
                    <span className="stat-icon">📋</span>
                  </div>
                </div>

                <div
                  className={`banner ${
                    chainValid ? 'banner-success' : 'banner-error'
                  }`}
                >
                  {chainValid
                    ? '✓ Integrity verified: All audit entries link cleanly in the SHA-256 hash chain.'
                    : '⚠ Warning: Hash-chain tampering detected in audit_logs.'}
                </div>

                <div className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <h3 style={{ fontSize: 16, color: '#172d59' }}>Recent Documents</h3>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => navigateTo('owned')}
                    >
                      View all
                    </button>
                  </div>
                  {documents.length === 0 ? (
                    <div className="empty-state">
                      No documents uploaded yet. Click <strong>↑ Upload</strong> in the top bar to store your first private file.
                    </div>
                  ) : (
                    <div className="doc-list">
                      {documents.slice(0, 4).map((doc) => (
                        <div className="doc-row" key={doc.id}>
                          <div className="doc-info">
                            <div className="doc-icon">{getFileIcon(doc.file_type)}</div>
                            <div>
                              <div className="doc-name">{doc.filename}</div>
                              <div className="doc-meta">
                                <span>{formatBytes(doc.file_size)}</span>
                                <span>•</span>
                                <span className="badge badge-neutral">
                                  {doc.active_shares_count || 0} active shares
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="doc-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openViewer(doc, 'download')}
                            >
                              View
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openShareModal(doc)}
                            >
                              Share
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* MY DOCUMENTS VIEW */}
            {activeView === 'owned' && (
              <>
                <div className="page-intro">
                  <h1>My Documents</h1>
                  <p>Files you own. Share with specific colleagues or revoke access immediately at any time.</p>
                </div>

                <div className="card">
                  <div className="upload-bar">
                    <div>
                      <h3>Upload Private Document</h3>
                      <p>Supported: PDF, PNG, JPG, TXT (max 10 MB). Private by default until explicitly shared.</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => topUploadInputRef.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? 'Uploading...' : '+ Choose File'}
                    </button>
                  </div>

                  {documents.length === 0 ? (
                    <div className="empty-state">
                      No documents uploaded yet. Upload your first confidential file above.
                    </div>
                  ) : (
                    <div className="doc-list">
                      {documents.map((doc) => (
                        <div className="doc-row" key={doc.id}>
                          <div className="doc-info">
                            <div className="doc-icon">{getFileIcon(doc.file_type)}</div>
                            <div>
                              <div className="doc-name">{doc.filename}</div>
                              <div className="doc-meta">
                                <span>{doc.file_type}</span>
                                <span>•</span>
                                <span>{formatBytes(doc.file_size)}</span>
                                <span>•</span>
                                <span>Uploaded {formatDate(doc.uploaded_at)}</span>
                                <span className="badge badge-neutral">
                                  {doc.active_shares_count || 0} active shares
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="doc-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openViewer(doc, 'download')}
                            >
                              View
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleDownloadFile(doc, false)}
                            >
                              Download
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openShareModal(doc)}
                            >
                              Share &amp; Access
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openDocumentAudit(doc)}
                            >
                              Audit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteDocument(doc)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* SHARED WITH ME VIEW */}
            {activeView === 'shared' && (
              <>
                <div className="page-intro">
                  <h1>Shared With Me</h1>
                  <p>Documents shared with your account. Server checks enforce view-only vs download permissions.</p>
                </div>

                <div className="card">
                  {sharedDocuments.length === 0 ? (
                    <div className="empty-state">
                      No documents are currently shared with you.
                    </div>
                  ) : (
                    <div className="doc-list">
                      {sharedDocuments.map((doc) => (
                        <div className="doc-row" key={doc.share_id || doc.id}>
                          <div className="doc-info">
                            <div className="doc-icon">{getFileIcon(doc.file_type)}</div>
                            <div>
                              <div className="doc-name">{doc.filename}</div>
                              <div className="doc-meta">
                                <span>
                                  Owner: {doc.owner_username} ({doc.owner_email})
                                </span>
                                <span>•</span>
                                <span>{formatBytes(doc.file_size)}</span>
                                <span>•</span>
                                <span
                                  className={`badge ${
                                    doc.permission === 'download'
                                      ? 'badge-download'
                                      : 'badge-view'
                                  }`}
                                >
                                  {doc.permission === 'download'
                                    ? 'View & Download'
                                    : 'View Only'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="doc-actions">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openViewer(doc, doc.permission)}
                            >
                              View
                            </button>
                            {doc.permission === 'download' && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => handleDownloadFile(doc, true)}
                              >
                                Download
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* AUDIT LOG VIEW */}
            {activeView === 'audit' && (
              <>
                <div className="page-intro">
                  <h1>Audit Log</h1>
                  <p>
                    Append-only record of uploads, sharing, revocations, access events, and sign-ins.
                  </p>
                </div>

                <div
                  className={`banner ${
                    chainValid ? 'banner-success' : 'banner-error'
                  }`}
                >
                  {chainValid
                    ? '✓ All audit entries link cleanly in the SHA-256 hash chain.'
                    : '⚠ Integrity check failed: One or more audit records were modified outside the application.'}
                </div>

                <div className="card">
                  <form className="filter-bar" onSubmit={handleApplyAuditFilter}>
                    <div className="filter-field">
                      <label>Search</label>
                      <input
                        type="text"
                        className="filter-input"
                        placeholder="Actor, document, details, or hash..."
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                      />
                    </div>

                    <div className="filter-field">
                      <label>Action</label>
                      <select
                        className="audit-select"
                        value={auditActionFilter}
                        onChange={(e) => setAuditActionFilter(e.target.value)}
                      >
                        <option value="">All actions</option>
                        <option value="REGISTER">Account registered</option>
                        <option value="LOGIN">Signed in</option>
                        <option value="LOGOUT">Signed out</option>
                        <option value="UPLOAD">Document uploaded</option>
                        <option value="SHARE">Access shared</option>
                        <option value="SHARE_UPDATE">Permission updated</option>
                        <option value="VIEW">Viewed</option>
                        <option value="DOWNLOAD">Downloaded</option>
                        <option value="REVOKE">Access revoked</option>
                        <option value="DELETE">Document deleted</option>
                      </select>
                    </div>

                    <button type="submit" className="btn btn-primary">
                      Filter
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleExportAuditCsv}
                      disabled={filteredAuditLogs.length === 0}
                    >
                      Export CSV
                    </button>
                  </form>

                  {filteredAuditLogs.length === 0 ? (
                    <div className="empty-state">No audit records match the current filter.</div>
                  ) : (
                    <div className="table-wrap">
                      <table className="audit-table">
                        <thead>
                          <tr>
                            <th>Time</th>
                            <th>Actor</th>
                            <th>Action</th>
                            <th>Document</th>
                            <th>Details</th>
                            <th>Hash</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAuditLogs.map((entry) => (
                            <tr key={entry.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                {formatDate(entry.timestamp)}
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>
                                  {entry.actor_username}
                                </div>
                                <small style={{ color: '#64748b' }}>
                                  {entry.actor_email}
                                </small>
                              </td>
                              <td>
                                <span
                                  className={`badge ${
                                    entry.action === 'REVOKE' ||
                                    entry.action === 'DELETE'
                                      ? 'badge-danger'
                                      : entry.action === 'DOWNLOAD'
                                        ? 'badge-download'
                                        : 'badge-view'
                                  }`}
                                >
                                  {ACTION_LABELS[entry.action] || entry.action}
                                </span>
                              </td>
                              <td>
                                {entry.document_name
                                  ? `${entry.document_name} (#${entry.document_id})`
                                  : '-'}
                              </td>
                              <td>{entry.details || '-'}</td>
                              <td>
                                <span
                                  className="hash-code"
                                  title={`prev: ${entry.previous_hash}\nhash: ${entry.entry_hash}`}
                                >
                                  {entry.entry_hash.slice(0, 10)}...
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* SECURITY OVERVIEW */}
            {activeView === 'security' && (
              <>
                <div className="page-intro">
                  <h1>Access &amp; Security Controls</h1>
                  <p>
                    Summary of active session protections and server-enforced guarantees for {user.email}.
                  </p>
                </div>

                <div className="card">
                  <div className="security-grid">
                    <div className="security-item">
                      <h4>G1 — Server-Side Authorization</h4>
                      <p>
                        Files are stored privately outside static web roots and served only after verifying your session and ownership or active share on the server.
                      </p>
                    </div>
                    <div className="security-item">
                      <h4>G2 — Immediate Revocation</h4>
                      <p>
                        Revoking a share sets <code>is_active = false</code> immediately and serves documents with <code>Cache-Control: no-store</code> so prior links stop working instantly.
                      </p>
                    </div>
                    <div className="security-item">
                      <h4>G3 — View vs Download Enforcement</h4>
                      <p>
                        View-only recipients can preview files inline via <code>/view</code>, while <code>/shared-download</code> returns 403 Forbidden unless explicit download permission is active.
                      </p>
                    </div>
                    <div className="security-item">
                      <h4>G4 &amp; G5 — Owner Control &amp; Hash-Chained Audit</h4>
                      <p>
                        Only document owners (or admins) can share, revoke, delete, or read a document&apos;s audit log. Audit entries are append-only and SHA-256 hash-linked.
                      </p>
                    </div>
                  </div>
                </div>
              </>
            )}
          </main>

          <footer className="workspace-footer">
            <span>TrustVault — Private by default, controlled sharing.</span>
            <span>Security actions are recorded in the audit log.</span>
          </footer>
        </div>

        {/* Share & Access Management Modal */}
        {shareDoc && (
          <div className="modal-backdrop" onClick={() => setShareDoc(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Share &amp; Access — {shareDoc.filename}</h3>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShareDoc(null)}
                >
                  Close
                </button>
              </div>

              <form onSubmit={handleGrantShare}>
                <div className="share-form-row">
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>Recipient Email</label>
                    <input
                      type="email"
                      placeholder="colleague@example.com"
                      value={shareEmail}
                      onChange={(e) => setShareEmail(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>Permission</label>
                    <select
                      value={sharePermission}
                      onChange={(e) => setSharePermission(e.target.value)}
                    >
                      <option value="view">View Only</option>
                      <option value="download">View &amp; Download</option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={shareSubmitting}
                  >
                    {shareSubmitting ? 'Sharing...' : 'Grant Access'}
                  </button>
                </div>
              </form>

              {shareBanner && (
                <div
                  className={`banner ${
                    shareBanner.type === 'error' ? 'banner-error' : 'banner-success'
                  }`}
                  style={{ marginBottom: 16 }}
                >
                  {shareBanner.text}
                </div>
              )}

              <h4 style={{ fontSize: 14, color: '#172d59', marginBottom: 10 }}>
                Access History &amp; Active Shares
              </h4>

              {sharesLoading ? (
                <p>Loading shares...</p>
              ) : sharesList.length === 0 ? (
                <p style={{ fontSize: 13, color: '#6b7890' }}>
                  This document has not been shared with anyone yet.
                </p>
              ) : (
                sharesList.map((share) => (
                  <div className="share-item" key={share.id}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {share.shared_with_name} ({share.shared_with})
                      </div>
                      <div style={{ fontSize: 12, color: '#6b7890' }}>
                        {share.is_active ? (
                          <span className="badge badge-download">Active</span>
                        ) : (
                          <span className="badge badge-danger">
                            Revoked {formatDate(share.revoked_at)}
                          </span>
                        )}
                      </div>
                    </div>

                    {share.is_active && (
                      <div className="doc-actions">
                        <select
                          className="audit-select"
                          style={{ width: 'auto' }}
                          value={share.permission}
                          onChange={(e) =>
                            handleChangeSharePermission(share.id, e.target.value)
                          }
                        >
                          <option value="view">View Only</option>
                          <option value="download">View &amp; Download</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleRevokeShare(share)}
                        >
                          Revoke Access
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Document Inline Viewer Modal */}
        {viewerDoc && (
          <div className="modal-backdrop" onClick={closeViewer}>
            <div
              className="modal-card modal-card-wide"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h3>{viewerDoc.filename}</h3>
                  <small style={{ color: '#64718a' }}>
                    Permission:{' '}
                    {viewerDoc.permission === 'download'
                      ? 'View & Download'
                      : 'View Only'}
                  </small>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={closeViewer}
                >
                  Close
                </button>
              </div>

              {viewerLoading && <div className="empty-state">Loading document...</div>}

              {viewerError && (
                <div className="banner banner-error">{viewerError}</div>
              )}

              {!viewerLoading && !viewerError && viewerContent && (
                <div>
                  {viewerContent.kind === 'pdf' && (
                    <iframe
                      title={viewerDoc.filename}
                      src={
                        viewerDoc.permission === 'view'
                          ? `${viewerContent.blobUrl}#toolbar=0`
                          : viewerContent.blobUrl
                      }
                      className="viewer-frame"
                    />
                  )}
                  {viewerContent.kind === 'image' && (
                    <img
                      src={viewerContent.blobUrl}
                      alt={viewerDoc.filename}
                      className="viewer-image"
                    />
                  )}
                  {viewerContent.kind === 'text' && (
                    <pre className="viewer-text">{viewerContent.text}</pre>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Per-Document Audit Modal */}
        {docAuditTarget && (
          <div
            className="modal-backdrop"
            onClick={() => setDocAuditTarget(null)}
          >
            <div
              className="modal-card modal-card-wide"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <h3>Audit Trail — {docAuditTarget.filename}</h3>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setDocAuditTarget(null)}
                >
                  Close
                </button>
              </div>

              {docAuditLoading ? (
                <div className="empty-state">Loading document audit logs...</div>
              ) : docAuditLogs.length === 0 ? (
                <div className="empty-state">No audit records for this document.</div>
              ) : (
                <div className="table-wrap">
                  <table className="audit-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Actor</th>
                        <th>Action</th>
                        <th>Details</th>
                        <th>Entry Hash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {docAuditLogs.map((entry) => (
                        <tr key={entry.id}>
                          <td>{formatDate(entry.timestamp)}</td>
                          <td>{entry.actor_email}</td>
                          <td>
                            <span className="badge badge-view">
                              {ACTION_LABELS[entry.action] || entry.action}
                            </span>
                          </td>
                          <td>{entry.details}</td>
                          <td>
                            <span className="hash-code">
                              {entry.entry_hash.slice(0, 10)}...
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="app-container">
      <header className="navbar">
        <div className="brand">
          <div className="brand-icon">T</div>
          <span>TrustVault</span>
        </div>

        <span className="secure-label">🔒 Secure Document Sharing</span>
      </header>

      <main className="main-content">
        <section className="welcome-section">
          <div className="welcome-icon">🛡️</div>

          <h1>
            Your documents.
            <br />
            Your control.
          </h1>

          <p>
            Store, share and manage your confidential documents securely with
            server-side authorization, instant revocation, and tamper-evident
            audit logs.
          </p>

          <div className="feature-list">
            <div>✓ Private by default — server-side authorization</div>
            <div>✓ Granular view-only and download permissions</div>
            <div>✓ Instant access revocation</div>
            <div>✓ Append-only SHA-256 hash-linked audit trail</div>
          </div>
        </section>

        <section className="auth-card">
          <div className="form-heading">
            <h2>{isLogin ? 'Welcome back!' : 'Create your account'}</h2>
            <p>
              {isLogin
                ? 'Sign in to access your secure vault.'
                : 'Join TrustVault and protect your documents.'}
            </p>
          </div>

          <div className="auth-tabs">
            <button
              type="button"
              className={isLogin ? 'active' : ''}
              onClick={() => {
                setIsLogin(true)
                setAuthBanner(null)
              }}
            >
              Login
            </button>

            <button
              type="button"
              className={!isLogin ? 'active' : ''}
              onClick={() => {
                setIsLogin(false)
                setAuthBanner(null)
              }}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {!isLogin && (
              <div className="form-group">
                <label>Full Name</label>
                <input
                  type="text"
                  placeholder="Enter your full name"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={80}
                  required
                />
              </div>
            )}

            <div className="form-group">
              <label>Email Address</label>
              <input
                type="email"
                placeholder="Enter your email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label>Password</label>
              <div className="password-field">
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={isLogin ? 1 : 12}
                  required
                />
                <button
                  type="button"
                  className="show-password"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {!isLogin && (
                <small>Password must contain at least 12 characters.</small>
              )}
            </div>

            <button
              type="submit"
              className="submit-button"
              disabled={loading}
            >
              {loading
                ? 'Please wait...'
                : isLogin
                  ? 'Sign In →'
                  : 'Create Account →'}
            </button>

            {authBanner && (
              <div
                className={`banner ${
                  authBanner.type === 'error' ? 'banner-error' : 'banner-success'
                }`}
                role="status"
              >
                {authBanner.text}
              </div>
            )}
          </form>

          <p className="security-note">
            🔐 Your documents are private and protected.
          </p>
        </section>
      </main>

      <footer>© 2026 TrustVault. Secure sharing. Complete control.</footer>
    </div>
  )
}

export default App
