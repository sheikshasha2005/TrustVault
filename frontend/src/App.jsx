import { useCallback, useEffect, useState } from 'react'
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

  // Dashboard state
  const [activeTab, setActiveTab] = useState('owned')
  const [statusBanner, setStatusBanner] = useState(null)
  const [documents, setDocuments] = useState([])
  const [sharedDocuments, setSharedDocuments] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [chainValid, setChainValid] = useState(true)
  const [auditActionFilter, setAuditActionFilter] = useState('')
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

  // Document-specific audit modal state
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

  // Hydrate existing server session on page load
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

  // Clean up object URL when viewer closes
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
        setActiveTab('owned')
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
      <div className="app-container">
        <header className="navbar">
          <div className="brand">
            <div className="brand-icon">T</div>
            <span>TrustVault</span>
          </div>

          <div className="nav-right">
            <span className="user-pill">
              <span>{user.username}</span>
              {user.role === 'admin' && (
                <span className="role-badge">Admin</span>
              )}
            </span>

            <button
              className="btn btn-secondary btn-sm"
              onClick={handleLogout}
              disabled={loading}
            >
              Logout
            </button>
          </div>
        </header>

        <main className="dashboard-main">
          <div className="dashboard-header">
            <div>
              <h1>Your Secure Vault</h1>
              <p>
                Signed in as {user.email}. All access checks and audit records are enforced server-side.
              </p>
            </div>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => loadDashboardData(auditActionFilter)}
              disabled={dataLoading}
            >
              {dataLoading ? 'Refreshing...' : 'Refresh All'}
            </button>
          </div>

          <div className="stats-row">
            <div
              className={`stat-card ${activeTab === 'owned' ? 'active' : ''}`}
              onClick={() => setActiveTab('owned')}
            >
              <div>
                <div className="stat-label">My Documents</div>
                <div className="stat-value">{documents.length}</div>
              </div>
              <span className="stat-icon">📁</span>
            </div>

            <div
              className={`stat-card ${activeTab === 'shared' ? 'active' : ''}`}
              onClick={() => setActiveTab('shared')}
            >
              <div>
                <div className="stat-label">Shared With Me</div>
                <div className="stat-value">{sharedDocuments.length}</div>
              </div>
              <span className="stat-icon">🤝</span>
            </div>

            <div
              className={`stat-card ${activeTab === 'audit' ? 'active' : ''}`}
              onClick={() => setActiveTab('audit')}
            >
              <div>
                <div className="stat-label">Audit Trail Events</div>
                <div className="stat-value">{auditLogs.length}</div>
              </div>
              <span className="stat-icon">📋</span>
            </div>
          </div>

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

          <section className="panel">
            <div className="panel-tabs">
              <button
                type="button"
                className={`tab-btn ${activeTab === 'owned' ? 'active' : ''}`}
                onClick={() => setActiveTab('owned')}
              >
                My Documents ({documents.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === 'shared' ? 'active' : ''}`}
                onClick={() => setActiveTab('shared')}
              >
                Shared With Me ({sharedDocuments.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
                onClick={() => setActiveTab('audit')}
              >
                Audit Trail ({auditLogs.length})
              </button>
            </div>

            {activeTab === 'owned' && (
              <div>
                <div className="upload-bar">
                  <div className="upload-bar-text">
                    <h3>Upload Private Document</h3>
                    <p>
                      Supported: PDF, PNG, JPG, TXT (max 10 MB). Private by default until explicitly shared.
                    </p>
                  </div>

                  <label className="btn btn-primary">
                    {uploading ? 'Uploading...' : '+ Upload Document'}
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.txt"
                      onChange={handleUpload}
                      disabled={uploading}
                      hidden
                    />
                  </label>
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
            )}

            {activeTab === 'shared' && (
              <div>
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
            )}

            {activeTab === 'audit' && (
              <div>
                <div className="audit-toolbar">
                  <div className="audit-toolbar-left">
                    <span
                      className={`chain-status ${
                        chainValid ? 'chain-ok' : 'chain-bad'
                      }`}
                    >
                      {chainValid
                        ? '✓ SHA-256 Hash Chain Verified'
                        : '⚠ Hash Chain Tampering Detected'}
                    </span>

                    <select
                      className="audit-select"
                      value={auditActionFilter}
                      onChange={(e) => {
                        const val = e.target.value
                        setAuditActionFilter(val)
                        fetchAuditLogs(val).catch((err) =>
                          setStatusBanner({ type: 'error', text: err.message }),
                        )
                      }}
                    >
                      <option value="">All Actions</option>
                      <option value="LOGIN">LOGIN</option>
                      <option value="REGISTER">REGISTER</option>
                      <option value="UPLOAD">UPLOAD</option>
                      <option value="SHARE">SHARE</option>
                      <option value="SHARE_UPDATE">SHARE_UPDATE</option>
                      <option value="VIEW">VIEW</option>
                      <option value="DOWNLOAD">DOWNLOAD</option>
                      <option value="REVOKE">REVOKE</option>
                      <option value="DELETE">DELETE</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => fetchAuditLogs(auditActionFilter)}
                  >
                    Re-verify Chain
                  </button>
                </div>

                {auditLogs.length === 0 ? (
                  <div className="empty-state">No audit records yet.</div>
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
                          <th>Entry Hash</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((entry) => (
                          <tr key={entry.id}>
                            <td>{formatDate(entry.timestamp)}</td>
                            <td>
                              <div>{entry.actor_username}</div>
                              <small>{entry.actor_email}</small>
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
                                {entry.action}
                              </span>
                            </td>
                            <td>
                              {entry.document_name
                                ? `${entry.document_name} (#${entry.document_id})`
                                : '—'}
                            </td>
                            <td>{entry.details}</td>
                            <td>
                              <span
                                className="hash-code"
                                title={`prev: ${entry.previous_hash}\nhash: ${entry.entry_hash}`}
                              >
                                {entry.entry_hash.slice(0, 14)}…
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        </main>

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
                            <span className="badge badge-view">{entry.action}</span>
                          </td>
                          <td>{entry.details}</td>
                          <td>
                            <span className="hash-code">
                              {entry.entry_hash.slice(0, 14)}…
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

        <footer>© 2026 TrustVault. Secure sharing. Complete control.</footer>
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
