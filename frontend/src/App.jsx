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

function getExtLabel(filename, mime) {
  const parts = String(filename || '').split('.')
  if (parts.length > 1) return parts.pop().toUpperCase().slice(0, 4)
  if (mime === 'application/pdf') return 'PDF'
  if (mime?.startsWith('image/')) return 'IMG'
  if (mime?.startsWith('text/')) return 'TXT'
  return 'FILE'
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

  // Navigation & file input
  const [activeTab, setActiveTab] = useState('overview')
  const fileInputRef = useRef(null)

  // Data state
  const [statusBanner, setStatusBanner] = useState(null)
  const [documents, setDocuments] = useState([])
  const [sharedDocuments, setSharedDocuments] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [chainValid, setChainValid] = useState(true)
  const [docSearch, setDocSearch] = useState('')
  const [sharedSearch, setSharedSearch] = useState('')
  const [auditActionFilter, setAuditActionFilter] = useState('')
  const [auditSearch, setAuditSearch] = useState('')
  const [appliedAuditSearch, setAppliedAuditSearch] = useState('')
  const [dataLoading, setDataLoading] = useState(false)
  const [uploading, setUploading] = useState(false)

  // Share modal
  const [shareDoc, setShareDoc] = useState(null)
  const [sharesList, setSharesList] = useState([])
  const [sharesLoading, setSharesLoading] = useState(false)
  const [shareEmail, setShareEmail] = useState('')
  const [sharePermission, setSharePermission] = useState('view')
  const [shareBanner, setShareBanner] = useState(null)
  const [shareSubmitting, setShareSubmitting] = useState(false)

  // Document inline viewer modal
  const [viewerDoc, setViewerDoc] = useState(null)
  const [viewerContent, setViewerContent] = useState(null)
  const [viewerLoading, setViewerLoading] = useState(false)
  const [viewerError, setViewerError] = useState('')

  // Per-document audit modal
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

  const totalActiveShares = useMemo(
    () => documents.reduce((sum, doc) => sum + (doc.active_shares_count || 0), 0),
    [documents],
  )

  const filteredOwnedDocs = useMemo(() => {
    const term = docSearch.trim().toLowerCase()
    if (!term) return documents
    return documents.filter((d) => d.filename.toLowerCase().includes(term))
  }, [docSearch, documents])

  const filteredSharedDocs = useMemo(() => {
    const term = sharedSearch.trim().toLowerCase()
    if (!term) return sharedDocuments
    return sharedDocuments.filter((d) =>
      [d.filename, d.owner_username, d.owner_email]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term),
    )
  }, [sharedDocuments, sharedSearch])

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
        setActiveTab('overview')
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
      setActiveTab('vault')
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
    link.download = `trustvault-audit-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  if (initializing) {
    return (
      <div className="vault-shell">
        <header className="vault-header">
          <div className="vault-header-inner">
            <div className="brand-mark">
              <div className="brand-hex">TV</div>
              <span>TrustVault</span>
            </div>
          </div>
        </header>
        <div className="empty-state">Verifying server session...</div>
      </div>
    )
  }

  if (user) {
    return (
      <div className="vault-shell">
        <header className="vault-header">
          <div className="vault-header-inner">
            <div className="brand-mark">
              <div className="brand-hex">TV</div>
              <span>TrustVault</span>
            </div>

            <nav className="nav-pills" aria-label="Primary navigation">
              <button
                type="button"
                className={`nav-pill ${activeTab === 'overview' ? 'active' : ''}`}
                onClick={() => setActiveTab('overview')}
              >
                Overview
              </button>
              <button
                type="button"
                className={`nav-pill ${activeTab === 'vault' ? 'active' : ''}`}
                onClick={() => setActiveTab('vault')}
              >
                My Vault <span className="pill-count">{documents.length}</span>
              </button>
              <button
                type="button"
                className={`nav-pill ${activeTab === 'shared' ? 'active' : ''}`}
                onClick={() => setActiveTab('shared')}
              >
                Shared With Me <span className="pill-count">{sharedDocuments.length}</span>
              </button>
              <button
                type="button"
                className={`nav-pill ${activeTab === 'audit' ? 'active' : ''}`}
                onClick={() => setActiveTab('audit')}
              >
                Audit Trail <span className="pill-count">{auditLogs.length}</span>
              </button>
              <button
                type="button"
                className={`nav-pill ${activeTab === 'security' ? 'active' : ''}`}
                onClick={() => setActiveTab('security')}
              >
                Security Model
              </button>
            </nav>

            <div className="header-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.txt"
                onChange={handleUpload}
                disabled={uploading}
                hidden
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? 'Uploading...' : '+ Upload File'}
              </button>

              <span className="account-tag" title={user.email}>
                <span className="status-pulse" />
                <span>{user.username}</span>
                {user.role === 'admin' && <span className="role-chip">Admin</span>}
              </span>

              <button
                type="button"
                className="header-btn-outline"
                onClick={handleLogout}
                disabled={loading}
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main className="vault-main">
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

          {/* OVERVIEW TAB */}
          {activeTab === 'overview' && (
            <>
              <section className="hero-strip">
                <div>
                  <h1>{user.username}&apos;s Confidential Vault</h1>
                  <p>
                    Signed in as {user.email} · Server-side authorization &amp;{' '}
                    {chainValid
                      ? 'SHA-256 audit chain verified'
                      : 'audit integrity alert'}
                  </p>
                </div>
                <div className="hero-strip-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                  >
                    {uploading ? 'Uploading...' : '+ Upload Document'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-light"
                    onClick={() => setActiveTab('audit')}
                  >
                    Inspect Audit Chain
                  </button>
                  <button
                    type="button"
                    className="btn btn-light"
                    onClick={() => loadDashboardData(auditActionFilter)}
                    disabled={dataLoading}
                  >
                    {dataLoading ? 'Syncing...' : '↻ Sync'}
                  </button>
                </div>
              </section>

              <section className="metrics-grid">
                <div className="metric-tile" onClick={() => setActiveTab('vault')}>
                  <div className="metric-label">Owned Files</div>
                  <div className="metric-val">{documents.length}</div>
                  <div className="metric-sub">Private by default</div>
                </div>
                <div className="metric-tile" onClick={() => setActiveTab('shared')}>
                  <div className="metric-label">Shared With Me</div>
                  <div className="metric-val">{sharedDocuments.length}</div>
                  <div className="metric-sub">Active incoming shares</div>
                </div>
                <div className="metric-tile" onClick={() => setActiveTab('vault')}>
                  <div className="metric-label">Active Shares Granted</div>
                  <div className="metric-val">{totalActiveShares}</div>
                  <div className="metric-sub">Revocable instantaneously</div>
                </div>
                <div className="metric-tile" onClick={() => setActiveTab('audit')}>
                  <div className="metric-label">Audit Events</div>
                  <div className="metric-val">{auditLogs.length}</div>
                  <div className="metric-sub">
                    {chainValid ? 'Chain intact' : 'Tampering flagged'}
                  </div>
                </div>
              </section>

              <section className="overview-split">
                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h2>Vault Documents</h2>
                      <div className="card-sub">Quick access to your recently uploaded files</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setActiveTab('vault')}
                    >
                      Open My Vault →
                    </button>
                  </div>

                  <div className="dropzone-bar">
                    <div>
                      <h4>Add a confidential file</h4>
                      <p>PDF, PNG, JPG, or TXT up to 10 MB — unreachable until shared.</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? 'Uploading...' : 'Select File'}
                    </button>
                  </div>

                  {documents.length === 0 ? (
                    <div className="empty-state">
                      Your vault is empty. Upload your first document above.
                    </div>
                  ) : (
                    <div className="doc-grid">
                      {documents.slice(0, 4).map((doc) => (
                        <div className="doc-item" key={doc.id}>
                          <div className="doc-left">
                            <div className="ext-badge">
                              {getExtLabel(doc.filename, doc.file_type)}
                            </div>
                            <div>
                              <div className="doc-title">{doc.filename}</div>
                              <div className="doc-sub">
                                <span>{formatBytes(doc.file_size)}</span>
                                <span className="badge badge-slate">
                                  {doc.active_shares_count || 0} shares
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
                              Preview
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

                <div className="surface-card">
                  <div className="card-head">
                    <div>
                      <h3>Live Security Timeline</h3>
                      <div className="card-sub">Latest hash-linked audit entries</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setActiveTab('audit')}
                    >
                      Full Log
                    </button>
                  </div>

                  {auditLogs.length === 0 ? (
                    <div className="empty-state">No audit events yet.</div>
                  ) : (
                    <div className="timeline">
                      {auditLogs.slice(0, 6).map((entry) => (
                        <div className="timeline-item" key={entry.id}>
                          <div className="timeline-dot" />
                          <div>
                            <div className="timeline-title">
                              {ACTION_LABELS[entry.action] || entry.action}
                              {entry.document_name ? ` · ${entry.document_name}` : ''}
                            </div>
                            <div className="timeline-meta">
                              {entry.actor_username} ({entry.actor_email}) · {formatDate(entry.timestamp)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {/* MY VAULT TAB */}
          {activeTab === 'vault' && (
            <section className="surface-card">
              <div className="card-head">
                <div>
                  <h2>My Vault</h2>
                  <div className="card-sub">
                    Only you can share, change permissions, revoke access, or delete these files.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                >
                  {uploading ? 'Uploading...' : '+ Upload Document'}
                </button>
              </div>

              <div className="doc-toolbar">
                <input
                  type="text"
                  className="search-input"
                  style={{ minWidth: 260, flex: 1, maxWidth: 420 }}
                  placeholder="Search owned documents by filename..."
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                />
                <span className="card-sub">
                  Showing {filteredOwnedDocs.length} of {documents.length} files
                </span>
              </div>

              {filteredOwnedDocs.length === 0 ? (
                <div className="empty-state">
                  {documents.length === 0
                    ? 'No documents uploaded yet. Click "+ Upload Document" to add a file.'
                    : 'No owned documents match your search.'}
                </div>
              ) : (
                <div className="doc-grid">
                  {filteredOwnedDocs.map((doc) => (
                    <div className="doc-item" key={doc.id}>
                      <div className="doc-left">
                        <div className="ext-badge">
                          {getExtLabel(doc.filename, doc.file_type)}
                        </div>
                        <div>
                          <div className="doc-title">{doc.filename}</div>
                          <div className="doc-sub">
                            <span>{doc.file_type}</span>
                            <span>•</span>
                            <span>{formatBytes(doc.file_size)}</span>
                            <span>•</span>
                            <span>{formatDate(doc.uploaded_at)}</span>
                            <span className="badge badge-teal">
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
            </section>
          )}

          {/* SHARED WITH ME TAB */}
          {activeTab === 'shared' && (
            <section className="surface-card">
              <div className="card-head">
                <div>
                  <h2>Shared With Me</h2>
                  <div className="card-sub">
                    Permissions are enforced server-side on every view and download request.
                  </div>
                </div>
              </div>

              <div className="doc-toolbar">
                <input
                  type="text"
                  className="search-input"
                  style={{ minWidth: 260, flex: 1, maxWidth: 420 }}
                  placeholder="Search by filename or owner email..."
                  value={sharedSearch}
                  onChange={(e) => setSharedSearch(e.target.value)}
                />
                <span className="card-sub">
                  {filteredSharedDocs.length} active share(s)
                </span>
              </div>

              {filteredSharedDocs.length === 0 ? (
                <div className="empty-state">
                  No active shared documents found for your account.
                </div>
              ) : (
                <div className="doc-grid">
                  {filteredSharedDocs.map((doc) => (
                    <div className="doc-item" key={doc.share_id || doc.id}>
                      <div className="doc-left">
                        <div className="ext-badge">
                          {getExtLabel(doc.filename, doc.file_type)}
                        </div>
                        <div>
                          <div className="doc-title">{doc.filename}</div>
                          <div className="doc-sub">
                            <span>
                              From: {doc.owner_username} ({doc.owner_email})
                            </span>
                            <span>•</span>
                            <span>{formatBytes(doc.file_size)}</span>
                            <span>•</span>
                            <span
                              className={`badge ${
                                doc.permission === 'download'
                                  ? 'badge-teal'
                                  : 'badge-amber'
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
            </section>
          )}

          {/* AUDIT TRAIL TAB */}
          {activeTab === 'audit' && (
            <>
              <div
                className={`banner ${
                  chainValid ? 'banner-success' : 'banner-error'
                }`}
              >
                {chainValid
                  ? '✓ SHA-256 Hash Chain Verified: Every audit record links cleanly from GENESIS to the latest event.'
                  : '⚠ Integrity Alert: Hash-chain verification failed. Database tampering detected.'}
              </div>

              <section className="surface-card">
                <div className="card-head">
                  <div>
                    <h2>Tamper-Evident Audit Trail</h2>
                    <div className="card-sub">
                      Append-only log of sign-ins, uploads, shares, views, downloads, revocations, and deletions.
                    </div>
                  </div>
                </div>

                <form className="audit-filters" onSubmit={handleApplyAuditFilter}>
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: 12,
                        fontWeight: 700,
                        color: '#475569',
                        marginBottom: 5,
                      }}
                    >
                      Search Events
                    </label>
                    <input
                      type="text"
                      className="search-input"
                      style={{ width: '100%' }}
                      placeholder="Filter by actor, filename, details, or hash..."
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                    />
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: 12,
                        fontWeight: 700,
                        color: '#475569',
                        marginBottom: 5,
                      }}
                    >
                      Action Type
                    </label>
                    <select
                      className="select-input"
                      style={{ width: '100%' }}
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
                    Apply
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
                  <div className="empty-state">No audit records match your filter.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="audit-table">
                      <thead>
                        <tr>
                          <th>Timestamp</th>
                          <th>Actor</th>
                          <th>Action</th>
                          <th>Document</th>
                          <th>Details</th>
                          <th>Entry Hash</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAuditLogs.map((entry) => (
                          <tr key={entry.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {formatDate(entry.timestamp)}
                            </td>
                            <td>
                              <div style={{ fontWeight: 700 }}>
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
                                    ? 'badge-red'
                                    : entry.action === 'DOWNLOAD'
                                      ? 'badge-teal'
                                      : 'badge-slate'
                                }`}
                              >
                                {ACTION_LABELS[entry.action] || entry.action}
                              </span>
                            </td>
                            <td>
                              {entry.document_name
                                ? `${entry.document_name} (#${entry.document_id})`
                                : '—'}
                            </td>
                            <td>{entry.details || '—'}</td>
                            <td>
                              <span
                                className="hash-pill"
                                title={`prev: ${entry.previous_hash}\nhash: ${entry.entry_hash}`}
                              >
                                {entry.entry_hash.slice(0, 12)}…
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {/* SECURITY MODEL TAB */}
          {activeTab === 'security' && (
            <section className="surface-card">
              <div className="card-head">
                <div>
                  <h2>Server-Enforced Security Guarantees</h2>
                  <div className="card-sub">
                    Every authorization check and hash-chain append runs exclusively on the backend.
                  </div>
                </div>
              </div>

              <div className="guarantees-grid">
                <div className="guarantee-box">
                  <h4>G1 — No Unauthorised Access</h4>
                  <p>
                    Documents are stored privately outside static routes and checked on the server against your session and ownership or active share on every request.
                  </p>
                </div>
                <div className="guarantee-box">
                  <h4>G2 — Immediate Revocation</h4>
                  <p>
                    Revoking access flips <code>is_active = false</code> immediately and serves all file responses with <code>Cache-Control: no-store</code>.
                  </p>
                </div>
                <div className="guarantee-box">
                  <h4>G3 — Granular Permissions</h4>
                  <p>
                    Recipients granted <code>view</code> can preview inline via <code>/view</code>, while <code>/shared-download</code> refuses them with HTTP 403.
                  </p>
                </div>
                <div className="guarantee-box">
                  <h4>G4 &amp; G5 — Owner Control &amp; Hash-Chained Audit</h4>
                  <p>
                    Only document owners (or admins) can share, revoke, delete, or view a file&apos;s audit log. Audit records are append-only and SHA-256 linked.
                  </p>
                </div>
              </div>
            </section>
          )}
        </main>

        <footer className="vault-footer">
          <div className="vault-footer-inner">
            <span>TrustVault · Private by default, enforced server-side.</span>
            <span>All security events are appended to the SHA-256 audit log.</span>
          </div>
        </footer>

        {/* Share & Access Management Modal */}
        {shareDoc && (
          <div className="modal-backdrop" onClick={() => setShareDoc(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Manage Access — {shareDoc.filename}</h3>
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
                    {shareSubmitting ? 'Granting...' : 'Grant Access'}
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

              <h4 style={{ fontSize: 13.5, color: '#0f172a', marginBottom: 10 }}>
                Access History &amp; Active Shares
              </h4>

              {sharesLoading ? (
                <p>Loading shares...</p>
              ) : sharesList.length === 0 ? (
                <p style={{ fontSize: 13, color: '#64748b' }}>
                  This document has not been shared yet.
                </p>
              ) : (
                sharesList.map((share) => (
                  <div className="share-item" key={share.id}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {share.shared_with_name} ({share.shared_with})
                      </div>
                      <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                        {share.is_active ? (
                          <span className="badge badge-teal">Active</span>
                        ) : (
                          <span className="badge badge-red">
                            Revoked {formatDate(share.revoked_at)}
                          </span>
                        )}
                      </div>
                    </div>

                    {share.is_active && (
                      <div className="doc-actions">
                        <select
                          className="select-input"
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
                  <small style={{ color: '#64748b' }}>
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
                        <th>Timestamp</th>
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
                            <span className="badge badge-slate">
                              {ACTION_LABELS[entry.action] || entry.action}
                            </span>
                          </td>
                          <td>{entry.details}</td>
                          <td>
                            <span className="hash-pill">
                              {entry.entry_hash.slice(0, 12)}…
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
    <div className="auth-shell">
      <section className="auth-hero">
        <div className="brand-mark">
          <div className="brand-hex">TV</div>
          <span>TrustVault</span>
        </div>

        <div className="hero-copy">
          <span className="hero-kicker">Server-Enforced Document Vault</span>
          <h1>Confidential files, strictly on your terms.</h1>
          <p>
            Every document starts private. Grant view-only or download permissions
            to colleagues, revoke access in one click, and verify every event in
            an append-only SHA-256 audit chain.
          </p>

          <div className="hero-pillars">
            <div className="pillar-box">
              <strong>Private Storage</strong>
              <span>Zero static URLs or client-only checks</span>
            </div>
            <div className="pillar-box">
              <strong>Instant Revocation</strong>
              <span>No-store headers + live share checks</span>
            </div>
            <div className="pillar-box">
              <strong>View vs Download</strong>
              <span>Role-scoped endpoints enforced server-side</span>
            </div>
            <div className="pillar-box">
              <strong>Hash-Linked Audit</strong>
              <span>Append-only trail with chain verification</span>
            </div>
          </div>
        </div>

        <div className="hero-foot">
          © 2026 TrustVault · Built with Flask, PostgreSQL &amp; React
        </div>
      </section>

      <section className="auth-panel-wrap">
        <div className="auth-card">
          <div className="form-heading">
            <h2>{isLogin ? 'Sign in to TrustVault' : 'Create your vault'}</h2>
            <p>
              {isLogin
                ? 'Access your owned and shared documents.'
                : 'Register an account to store and share files securely.'}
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
              Sign In
            </button>
            <button
              type="button"
              className={!isLogin ? 'active' : ''}
              onClick={() => {
                setIsLogin(false)
                setAuthBanner(null)
              }}
            >
              Create Account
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
                placeholder="you@example.com"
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
                  ? 'Enter Vault →'
                  : 'Create Vault Account →'}
            </button>

            {authBanner && (
              <div
                className={`banner ${
                  authBanner.type === 'error' ? 'banner-error' : 'banner-success'
                }`}
                style={{ marginTop: 14 }}
                role="status"
              >
                {authBanner.text}
              </div>
            )}
          </form>
        </div>
      </section>
    </div>
  )
}

export default App
