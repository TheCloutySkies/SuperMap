import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSuperMapAccount } from './SuperMapAccounts'
import ItemMenu from './ItemMenu'
import { MODE_CATALOG, getModeVisibility, setModeVisibility } from './menuCatalog'
import { personHandle, personNumber, personTitle } from './accountIdentity'
import SystemEmojiButton from './SystemEmoji'
import { presenceLabel, presenceValue, when } from './messageBits'
import {
  hashVaultPasscode,
  passcodeDigitsOk,
  setVaultUnlocked,
  vaultPasscodeMatches,
  vaultUnlocked,
} from './vaultLock'
import {
  createProfilePost,
  deleteProfilePost,
  subscribeProfilePosts,
  subscribeReports,
  markReportReviewed,
} from './socialData'
import ModerationPanel from './ModerationPanel'
import { answerRequest, palsOf, privacyOf, removePal, subscribePals, subscribeRequests } from './pals'
import { raiseError } from '../../lib/xpErrors'

function PresenceDot({ presence }) {
  const label = presenceLabel(presence)
  return <span className={`sm-presence sm-presence--${presenceValue(presence)}`} title={label} aria-label={label} />
}

export default function AccountWorkspace() {
  const account = useSuperMapAccount()
  const { user, workspaceTab, setWorkspaceTab, openMessages, messengerOpen } = account
  const navigate = useNavigate()
  const tab = workspaceTab === 'infrastructure' ? 'reports' : workspaceTab
  const tabs = [
    ['vault', 'Vault'],
    ['profile', 'Profile'],
    ['messages', 'Messages'],
    ['settings', 'Settings'],
  ]
  return (
    <div className="xp-page sm-account-page">
      <div className="xp-page-tools" role="toolbar" aria-label="User Accounts">
        <span className="sm-page-title">User Accounts</span>
        <span className="xp-spacer" />
        {/* The way back to the desktop from here: the account window used to be
            a sheet with no door out of it but Sign out and a reload. */}
        <button type="button" onClick={() => navigate('/')}>Dashboard</button>
        <button type="button" onClick={account.signOutUser}>Sign out</button>
      </div>
      {/* The banner is who this window belongs to: a Windows XP account page
          said so at the top instead of starting on an empty sheet. */}
      <section className="sm-account-banner" aria-label="This account">
        <span className="sm-account-avatar" aria-hidden="true">{user?.emoji || '◈'}</span>
        <div className="sm-account-banner-copy">
          <h2><PresenceDot presence={user?.presence} />{personTitle(user)}</h2>
          <p>{personHandle(user)} · #{personNumber(user)}</p>
          {user?.bulletinTagline ? <p className="sm-account-tagline">{user.bulletinTagline}</p> : null}
        </div>
        <dl className="sm-account-stats">
          <div><dt>Pals</dt><dd>{palsOf(user).length}</dd></div>
          <div><dt>Vault</dt><dd>{account.vault?.length || 0}</dd></div>
          <div><dt>Unread</dt><dd>{account.unread || 0}</dd></div>
        </dl>
      </section>
      <menu role="tablist" className="xp-tabs" aria-label="Account sections">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === 'messages' ? messengerOpen : tab === id}
            className={id === 'messages' ? (messengerOpen ? 'active' : '') : (tab === id ? 'active' : '')}
            onClick={() => {
              setWorkspaceTab(id)
              // The messenger is a window of its own, so the tab opens it
              // rather than drawing a second copy of it inside this window.
              if (id === 'messages') openMessages()
            }}
          >
            {label}
          </button>
        ))}
      </menu>
      <div className="xp-page-body">
        {tab === 'vault' ? (
          <>
            <VaultPanel />
            <section className="sm-card">
              <h3>Reports</h3>
              <p className="sm-local-note">Reports are kept with your cases in Batman Mode. Open the report editor there.</p>
              <button type="button" className="sm-primary-btn" onClick={() => navigate('/batman/reports')}>
                Open report editor
              </button>
            </section>
          </>
        ) : null}
        {tab === 'profile' ? <ProfilePanel /> : null}
        {tab === 'settings' ? <SettingsPanel /> : null}
        {tab === 'messages' ? (
          <section className="sm-messenger-card">
            <h3>Messenger</h3>
            <p className="sm-local-note">
              {messengerOpen
                ? 'The messenger is open over the desktop beside this window. Its Close button puts it away.'
                : 'The messenger opens over the desktop as a window of its own, as it did on Windows XP.'}
            </p>
            <button type="button" className="sm-primary-btn" onClick={() => openMessages()}>
              {messengerOpen ? 'Show the messenger' : 'Open the messenger'}
            </button>
          </section>
        ) : null}
      </div>
    </div>
  )
}

function splitTags(value) {
  return [...new Set(String(value || '').split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 12)
}

function VaultPanel() {
  const { user } = useSuperMapAccount()
  const lock = user?.vaultLock
  const lockKey = lock ? `${user?.uid || ''}:${lock.hash}` : ''
  const [unlocked, setUnlocked] = useState(() => !lock || vaultUnlocked(user?.uid))
  const [code, setCode] = useState('')
  const [lockError, setLockError] = useState('')
  const [busy, setBusy] = useState(false)
  const [seenLock, setSeenLock] = useState(lockKey)
  if (seenLock !== lockKey) {
    setSeenLock(lockKey)
    setUnlocked(!lock || vaultUnlocked(user?.uid))
    setCode('')
    setLockError('')
  }

  async function unlock(event) {
    event.preventDefault()
    if (!user?.uid || !lock) return
    setBusy(true)
    let ok = false
    try {
      ok = await vaultPasscodeMatches(code, lock, user.uid)
    } catch (error) {
      setLockError(error.message || 'Could not check the passcode')
      setBusy(false)
      return
    }
    setBusy(false)
    if (!ok) {
      setLockError('Wrong passcode')
      setCode('')
      return
    }
    setVaultUnlocked(user.uid, true)
    setUnlocked(true)
    setCode('')
  }

  if (lock && !unlocked) {
    return (
      <section className="sm-vault">
        <h3>Vault locked</h3>
        <p className="sm-local-note">Enter the {lock.digits}-digit passcode for this account.</p>
        <form className="sm-form sm-pin-form" onSubmit={unlock}>
          <label>
            Passcode
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={lock.digits}
              value={code}
              onChange={(event) => {
                setLockError('')
                setCode(event.target.value.replace(/\D/g, '').slice(0, lock.digits))
              }}
            />
          </label>
          {lockError ? <p className="sm-auth-error">{lockError}</p> : null}
          <button type="submit" className="sm-primary-btn" disabled={busy || code.length !== lock.digits}>{busy ? '…' : 'Unlock'}</button>
        </form>
      </section>
    )
  }

  return <VaultLibrary onLock={lock ? () => { setVaultUnlocked(user.uid, false); setUnlocked(false) } : null} />
}

function VaultLibrary({ onLock }) {
  const { vault, updateSavedItem, deleteSavedItem, beginAddPlace, createPinList, createVaultFolder, showToast } = useSuperMapAccount()
  const [folderFilter, setFolderFilter] = useState('all')
  const [tagFilter, setTagFilter] = useState('')
  const [query, setQuery] = useState('')
  const [making, setMaking] = useState('')
  const [draftName, setDraftName] = useState('')
  const [draftFolder, setDraftFolder] = useState('')
  const [draftIcon, setDraftIcon] = useState('📋')
  const [viewingList, setViewingList] = useState('')

  const folders = vault.filter((item) => item.payload?.kind === 'vault-folder')
  const lists = vault.filter((item) => item.payload?.kind === 'pin-list')
  const places = vault.filter((item) => item.type === 'place')
  const otherItems = vault.filter((item) => item.type !== 'place' && item.payload?.kind !== 'pin-list' && item.payload?.kind !== 'vault-folder')
  const folderNames = [...new Set([
    ...folders.map((item) => item.title),
    ...vault.map((item) => String(item.payload?.folder || '').trim()).filter(Boolean),
  ])]
  const listNames = [...new Set([
    ...lists.map((item) => item.title),
    ...places.map((item) => item.payload?.listName || 'General'),
  ])].filter(Boolean)
  const tags = [...new Set(vault.flatMap((item) => item.tags || []))]
  const needle = query.trim().toLowerCase()

  function matchesQuery(item) {
    if (!needle) return true
    const hay = `${item.title || ''} ${item.summary || ''} ${(item.tags || []).join(' ')}`.toLowerCase()
    return hay.includes(needle)
  }

  function inFolder(item) {
    if (folderFilter === 'all') return true
    const name = String(item.payload?.folder || '').trim()
    if (folderFilter === 'none') return !name
    return name === folderFilter
  }

  function hasTag(item) {
    if (!tagFilter) return true
    return (item.tags || []).includes(tagFilter)
  }

  async function makeRecord(event) {
    event.preventDefault()
    const result = making === 'folder'
      ? await createVaultFolder(draftName, draftIcon || '📁')
      : await createPinList(draftName, { folder: draftFolder, icon: draftIcon || '📋' })
    if (!result?.ok) return
    showToast({ tone: 'success', message: making === 'folder' ? 'Folder created' : 'List created' })
    setDraftName('')
    setMaking('')
    if (making === 'list') setViewingList(result.name || draftName.trim())
  }

  const visibleLists = (viewingList ? listNames.filter((name) => name === viewingList) : listNames)
    .filter((name) => {
      if (viewingList) return true
      const record = lists.find((item) => item.title === name)
      const listPlaces = places.filter((item) => (item.payload?.listName || 'General') === name)
      const folderOk = record
        ? inFolder(record)
        : folderFilter === 'all' || (folderFilter === 'none' && name === 'General') || listPlaces.some(inFolder)
      if (!folderOk) return false
      if (tagFilter && !listPlaces.some(hasTag) && !(record && hasTag(record))) return false
      if (needle && !listPlaces.some(matchesQuery) && !(record && matchesQuery(record))) return false
      return true
    })

  return (
    <section className="sm-vault">
      <div className="sm-vault-toolbar">
        <p className="sm-local-note">Lists, folders, icons, and tags stay on this account.</p>
        <div className="sm-card-actions">
          <button type="button" className="sm-primary-btn" onClick={beginAddPlace}>Add a place</button>
          <button type="button" className="sm-ghost-btn" onClick={() => { setMaking(making === 'list' ? '' : 'list'); setDraftIcon('📋') }}>New list</button>
          <button type="button" className="sm-ghost-btn" onClick={() => { setMaking(making === 'folder' ? '' : 'folder'); setDraftIcon('📁') }}>New folder</button>
          {onLock ? <button type="button" className="sm-ghost-btn" onClick={onLock}>Lock vault</button> : null}
        </div>
        {making ? (
          <form className="sm-form sm-vault-create" onSubmit={makeRecord}>
            <label>
              {making === 'folder' ? 'Folder name' : 'List name'}
              <input value={draftName} onChange={(event) => setDraftName(event.target.value)} maxLength={80} required />
            </label>
            {making === 'list' ? (
              <label>
                Folder
                <select value={draftFolder} onChange={(event) => setDraftFolder(event.target.value)}>
                  <option value="">No folder</option>
                  {folderNames.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            ) : null}
            <SystemEmojiButton label="Icon" value={draftIcon} onPick={setDraftIcon} />
            <button type="submit" className="sm-primary-btn">{making === 'folder' ? 'Create folder' : 'Create list'}</button>
          </form>
        ) : null}
        <div className="sm-vault-filters">
          <label>
            Folder
            <select value={folderFilter} onChange={(event) => { setFolderFilter(event.target.value); setViewingList('') }}>
              <option value="all">All folders</option>
              <option value="none">No folder</option>
              {folderNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            Search
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or tag" />
          </label>
        </div>
        {tags.length ? (
          <div className="sm-tag-row">
            <button type="button" className={!tagFilter ? 'active' : ''} onClick={() => setTagFilter('')}>All tags</button>
            {tags.map((tag) => (
              <button key={tag} type="button" className={tagFilter === tag ? 'active' : ''} onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}>{tag}</button>
            ))}
          </div>
        ) : null}
      </div>
      {viewingList ? (
        <button type="button" className="sm-ghost-btn" onClick={() => setViewingList('')}>All lists</button>
      ) : null}
      {folders.filter(inFolder).filter(matchesQuery).map((folder) => (
        <div key={folder.id} className="sm-list-head">
          <h3>{folder.payload?.icon || '📁'} {folder.title}</h3>
          <div className="sm-card-actions">
            <SystemEmojiButton label="Folder icon" value={folder.payload?.icon || '📁'} onPick={(mark) => updateSavedItem(folder.id, { payload: { ...(folder.payload || {}), icon: mark } })} />
            <button type="button" className="sm-ghost-btn" onClick={() => setFolderFilter(folder.title)}>View</button>
            <button type="button" className="sm-ghost-btn" onClick={() => deleteSavedItem(folder.id)}>Delete folder</button>
          </div>
        </div>
      ))}
      {visibleLists.map((name) => {
        const listRecord = lists.find((item) => item.title === name)
        const listPlaces = places.filter((item) => (item.payload?.listName || 'General') === name && inFolder(item) && hasTag(item) && matchesQuery(item))
        if (!viewingList && tagFilter && listPlaces.length === 0) return null
        if (!viewingList && needle && listPlaces.length === 0 && !(listRecord && matchesQuery(listRecord))) return null
        return (
          <div key={name}>
            <div className="sm-list-head">
              <h3>{listRecord?.payload?.icon || '📋'} {name}</h3>
              <div className="sm-card-actions">
                <button type="button" className="sm-ghost-btn" onClick={() => setViewingList(name)}>View</button>
                {listRecord ? <button type="button" className="sm-ghost-btn" onClick={() => deleteSavedItem(listRecord.id)}>Delete list</button> : null}
              </div>
            </div>
            {listRecord ? (
              <p className="sm-local-note">
                {listRecord.payload?.folder ? `Folder ${listRecord.payload.folder}` : 'No folder'}
                {(listRecord.tags || []).length ? ` · ${listRecord.tags.join(', ')}` : ''}
              </p>
            ) : null}
            {listPlaces.length === 0 ? <p className="sm-local-note">No places in this list yet.</p> : null}
            <div className="sm-card-grid">
              {listPlaces.map((item) => (
                <VaultCard key={`${item.id}:${item.updatedAtMs || 0}:${(item.tags || []).join(',')}`} item={item} listNames={listNames} folderNames={folderNames} />
              ))}
            </div>
          </div>
        )
      })}
      {otherItems.filter(inFolder).filter(hasTag).filter(matchesQuery).length ? (
        <div>
          <div className="sm-list-head"><h3>Saved</h3></div>
          <div className="sm-card-grid">
            {otherItems.filter(inFolder).filter(hasTag).filter(matchesQuery).map((item) => (
              <VaultCard key={`${item.id}:${item.updatedAtMs || 0}:${(item.tags || []).join(',')}`} item={item} listNames={listNames} folderNames={folderNames} />
            ))}
          </div>
        </div>
      ) : null}
      {vault.length === 0 ? <p className="sm-local-note">Nothing saved yet. Make a list or a folder, or add a place.</p> : null}
    </section>
  )
}

function VaultCard({ item, listNames, folderNames }) {
  const { updateSavedItem, deleteSavedItem } = useSuperMapAccount()
  const [tags, setTags] = useState((item.tags || []).join(', '))
  const payload = item.payload && typeof item.payload === 'object' ? item.payload : {}

  function savePayload(patch) {
    updateSavedItem(item.id, { payload: { ...payload, ...patch } })
  }

  return (
    <article className="sm-card">
      <span className="sm-type-badge">{payload.icon || (item.type === 'place' ? '📍' : '▤')} {item.type}</span>
      <h3>{item.title}</h3>
      {item.summary ? <p className="sm-card-summary">{item.summary}</p> : null}
      {item.location ? <p className="sm-card-summary">{Number(item.location.lat).toFixed(3)}, {Number(item.location.lon).toFixed(3)}</p> : null}
      {(item.tags || []).length ? <p className="sm-card-summary">{item.tags.map((tag) => `#${tag}`).join(' ')}</p> : null}
      <div className="sm-card-actions">
        {item.location ? (
          <button type="button" className="sm-ghost-btn" onClick={() => {
            window.dispatchEvent(new CustomEvent('supermap:show-place', {
              detail: { lat: item.location.lat, lon: item.location.lon, title: item.title, zoom: 12 },
            }))
          }}>Show on map</button>
        ) : null}
        {item.type === 'map' && payload.kind !== 'pin-list' && payload.kind !== 'vault-folder' ? (
          <button type="button" className="sm-ghost-btn" onClick={() => {
            window.dispatchEvent(new CustomEvent('supermap:load-map-recipe', { detail: item.payload }))
          }}>Load in Print</button>
        ) : null}
        <button type="button" className="sm-ghost-btn" onClick={() => updateSavedItem(item.id, { pinned: !item.pinned })}>{item.pinned ? 'Unpin' : 'Pin'}</button>
        <button type="button" className="sm-danger-btn" onClick={() => deleteSavedItem(item.id)}>Delete</button>
      </div>
      <div className="sm-organize">
        <SystemEmojiButton label="Icon" value={payload.icon || ''} onPick={(mark) => savePayload({ icon: mark })} />
        {item.type === 'place' ? (
          <label>
            List
            <select value={payload.listName || 'General'} onChange={(event) => savePayload({ listName: event.target.value })}>
              {listNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        ) : null}
        <label>
          Folder
          <select value={payload.folder || ''} onChange={(event) => savePayload({ folder: event.target.value })}>
            <option value="">No folder</option>
            {folderNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label>
          Tags
          <input
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            onBlur={() => updateSavedItem(item.id, { tags: splitTags(tags) })}
            placeholder="field, watch"
          />
        </label>
      </div>
    </article>
  )
}

function ProfilePanel() {
  const { user, showToast } = useSuperMapAccount()
  const [posts, setPosts] = useState([])
  const [thought, setThought] = useState('')
  const [posting, setPosting] = useState(false)
  useEffect(() => subscribeProfilePosts(user?.uid, setPosts), [user?.uid])
  const thoughts = posts.filter((post) => post.type === 'thought' && post.parentId)
  const visible = posts.filter((post) => !post.parentId)

  async function postThought(event) {
    event.preventDefault()
    const text = thought.trim()
    if (!text || !user) return
    if (user.anonymous === true) {
      showToast({ tone: 'info', message: 'Guest accounts can read. Sign in with an email to post a thought.' })
      return
    }
    setPosting(true)
    try {
      await createProfilePost(user, { type: 'thought', title: text, summary: text })
      setThought('')
      showToast({ tone: 'success', message: 'Thought posted' })
    } catch (error) {
      showToast({ tone: 'danger', message: error.message || 'Could not post that' })
    } finally {
      setPosting(false)
    }
  }

  return (
    <section className="sm-vault sm-profile-panel">
      <div className="sm-profile-card">
        <div className="sm-profile-cover" aria-hidden="true" />
        <div className="sm-profile-head">
          <span className="sm-profile-avatar" aria-hidden="true">{user?.emoji || '◈'}</span>
          <div className="sm-profile-copy">
            <h2><PresenceDot presence={user?.presence} />{personTitle(user)}</h2>
            <p className="sm-local-note">{personHandle(user)}</p>
            {user?.bulletinTagline ? <p className="sm-public-tagline">{user.bulletinTagline}</p> : null}
            {user?.bio ? <p className="sm-bio">{user.bio}</p> : null}
          </div>
        </div>
      </div>
      <form className="sm-form sm-thought-form" onSubmit={postThought}>
        <label>
          Leave a thought
          <textarea value={thought} onChange={(event) => setThought(event.target.value)} maxLength={600} rows={3} placeholder="Write something" />
        </label>
        <button type="submit" className="sm-primary-btn" disabled={posting || !thought.trim()}>{posting ? '…' : 'Post'}</button>
      </form>
      {visible.map((post) => {
        const notes = thoughts.filter((row) => row.parentId === post.id)
        const menuItem = {
          id: post.id,
          ownerUid: post.ownerUid,
          type: post.type || 'article',
          title: post.title,
          summary: post.summary || '',
          url: post.sourceUrl || '',
          lat: post.lat,
          lon: post.lon,
        }
        return (
          <article key={post.id} className="sm-card has-item-menu">
            <ItemMenu item={menuItem} profilePost />
            {post.type === 'thought' ? <span className="sm-type-badge">Thought</span> : null}
            <h3>{post.type === 'thought' ? (post.summary || post.title) : post.title}</h3>
            {post.type !== 'thought' && post.summary ? <p className="sm-card-summary">{post.summary}</p> : null}
            {post.sourceUrl ? <a href={post.sourceUrl} target="_blank" rel="noopener noreferrer">Source</a> : null}
            {notes.map((note) => (
              <p key={note.id} className="sm-thought">
                {note.summary || note.title}
                <button type="button" className="sm-ghost-btn" onClick={() => deleteProfilePost(note).catch((error) => showToast({ tone: 'danger', message: error.message || 'Could not remove it' }))}>Remove</button>
              </p>
            ))}
          </article>
        )
      })}
      {visible.length === 0 ? <p className="sm-local-note">No profile posts yet.</p> : null}
    </section>
  )
}

function SettingsPanel() {
  const { user, updateAccount, deleteAccount } = useSuperMapAccount()
  const [name, setName] = useState(user?.displayName || '')
  const [emoji, setEmoji] = useState(user?.emoji || '◈')
  const [bio, setBio] = useState(user?.bio || '')
  const [tagline, setTagline] = useState(user?.bulletinTagline || '')
  const [presence, setPresence] = useState(presenceValue(user?.presence))
  const [discoverable, setDiscoverable] = useState(user?.discoverable !== false)
  const [modes, setModes] = useState(getModeVisibility)
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  async function onSave(event) {
    event.preventDefault()
    setError('')
    const result = await updateAccount({ displayName: name, emoji, discoverable, bio, presence, bulletinTagline: tagline })
    setSaved(result.ok ? 'Saved' : '')
    if (!result.ok) {
      setError(result.error || 'Could not save')
      raiseError('Settings not saved', result.error || 'The account settings did not save.')
    }
  }

  function toggleMode(id) {
    const next = { ...modes, [id]: !modes[id] }
    setModes(next)
    setModeVisibility(next)
    updateAccount({ modeVisibility: getModeVisibility() }).catch?.(() => {})
  }

  return (
    <section className="sm-vault sm-settings-groups">
      <details className="sm-settings-group" open>
        <summary>Profile &amp; presence</summary>
        <div className="sm-settings-body">
          <form className="sm-form" onSubmit={onSave}>
        <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required /></label>
        <label>Bio<textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={280} rows={3} placeholder="A short bio other people can see" /></label>
        <fieldset className="sm-bulletin-settings">
          <legend>Bulletin profile</legend>
          <label>
            Tagline
            <input value={tagline} onChange={(event) => setTagline(event.target.value)} maxLength={80} placeholder="A title under your name on the board" />
          </label>
          <p className="sm-local-note">Shows under your name on The Bulletin Board, like a custom title on an old forum.</p>
          <div className="sm-bulletin-preview" aria-hidden="true">
            <span>{emoji || '◈'}</span>
            <strong>{name.trim() || personTitle(user)}</strong>
            {tagline.trim() ? <em>{tagline.trim()}</em> : null}
          </div>
        </fieldset>
        <label>
          Status
          <select value={presence} onChange={(event) => setPresence(event.target.value)}>
            <option value="online">Online</option>
            <option value="away">Away</option>
            <option value="busy">Busy</option>
            <option value="incognito">Invisible</option>
            <option value="offline">Offline</option>
          </select>
        </label>
        <div>
          <span>Profile emoji</span>
          <SystemEmojiButton label="Profile emoji" value={emoji} onPick={setEmoji} />
        </div>
        <label className="sm-check">
          <input type="checkbox" checked={discoverable} onChange={(event) => setDiscoverable(event.target.checked)} />
          Let other people find me and send messages
        </label>
        <p className="sm-local-note">Username {personHandle(user)} · Account #{personNumber(user)}. Assigned to this account and saved with it. Your email stays off your public profile.</p>
        {error ? <p className="sm-auth-error">{error}</p> : null}
        {saved ? <p className="sm-local-note">{saved}</p> : null}
        <button type="submit" className="sm-primary-btn">Save profile</button>
      </form>
        </div>
      </details>

      <details className="sm-settings-group">
        <summary>Privacy</summary>
        <div className="sm-settings-body"><PrivacySettings /></div>
      </details>

      <details className="sm-settings-group">
        <summary>Palantir Pals</summary>
        <div className="sm-settings-body"><PalsSettings /></div>
      </details>

      <details className="sm-settings-group">
        <summary>Vault &amp; passcode</summary>
        <div className="sm-settings-body"><VaultPasscodeForm /></div>
      </details>

      <details className="sm-settings-group">
        <summary>Menu &amp; appearance</summary>
        <div className="sm-settings-body">
          <p className="sm-local-note">Home and Settings stay on the rail and the circular menu.</p>
          {MODE_CATALOG.filter((mode) => !mode.pinned).map((mode) => (
            <label key={mode.id} className="sm-check">
              <input type="checkbox" checked={modes[mode.id] !== false} onChange={() => toggleMode(mode.id)} />
              {mode.icon} {mode.label}
            </label>
          ))}
        </div>
      </details>

      <details className="sm-settings-group">
        <summary>Delete account</summary>
        <div className="sm-settings-body">
          <form className="sm-form" onSubmit={async (event) => {
            event.preventDefault()
            setError('')
            const result = await deleteAccount(confirm)
            if (!result.ok) setError(result.error || 'Could not delete the account')
          }}>
            <h3>Delete account</h3>
            <p className="sm-local-note">Type your display name or username. This removes the account, saved items, and profile posts.</p>
            <label>Display name<input value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
            <button type="submit" className="sm-danger-btn">Delete account</button>
          </form>
        </div>
      </details>
    </section>
  )
}

function PrivacySettings() {
  const { user, updateAccount, showToast } = useSuperMapAccount()
  const privacy = privacyOf(user)
  const [visibility, setVisibility] = useState(privacy.visibility)
  const [searchable, setSearchable] = useState(privacy.searchable)
  const [showPals, setShowPals] = useState(privacy.showPals)
  const [busy, setBusy] = useState(false)

  async function onSave(event) {
    event.preventDefault()
    setBusy(true)
    const result = await updateAccount({ visibility, searchable, showPals })
    setBusy(false)
    showToast(result.ok
      ? { tone: 'success', message: 'Privacy saved' }
      : { tone: 'danger', message: result.error || 'Could not save the privacy settings' })
  }

  return (
    <form className="sm-form" onSubmit={onSave}>
      <h3>Who sees this profile</h3>
      <label className="sm-check">
        <input type="radio" name="sm-visibility" checked={visibility === 'public'} onChange={() => setVisibility('public')} />
        Public — anyone who opens this profile reads its posts
      </label>
      <label className="sm-check">
        <input type="radio" name="sm-visibility" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
        Private — only this account and its pals read its posts
      </label>
      <label className="sm-check">
        <input type="checkbox" checked={searchable} onChange={(event) => setSearchable(event.target.checked)} />
        List this account in the people search
      </label>
      <label>
        Who may see the pal list
        <select value={showPals} onChange={(event) => setShowPals(event.target.value)}>
          <option value="everyone">Everyone</option>
          <option value="pals">Pals only</option>
          <option value="nobody">Nobody</option>
        </select>
      </label>
      <p className="sm-local-note">A private profile still carries its name on messages and the boards. Its posts open for pals only.</p>
      <button type="submit" className="sm-primary-btn" disabled={busy}>{busy ? '…' : 'Save privacy'}</button>
    </form>
  )
}

/** Requests and the pal list, both read from the friend_requests collection. */
function PalsSettings() {
  const { user, showToast } = useSuperMapAccount()
  const [requests, setRequests] = useState([])
  const [senders, setSenders] = useState([])
  const [palProfiles, setPalProfiles] = useState([])
  const [palIds, setPalIds] = useState(() => palsOf(user))
  const senderKey = requests.map((row) => row.fromUid).join(',')

  // An accepted pal lands in the database, not in this chat's copy of the
  // account, so the list starts from the account and then follows this panel.
  useEffect(() => subscribeRequests(user?.uid, setRequests), [user?.uid])
  useEffect(() => (senderKey ? subscribePals(senderKey.split(','), setSenders) : undefined), [senderKey])
  useEffect(() => subscribePals(palIds, setPalProfiles), [palIds])

  function personFor(uid) {
    return palProfiles.find((row) => row.uid === uid) || senders.find((row) => row.uid === uid) || { uid }
  }

  async function answer(request, accept) {
    const result = await answerRequest(request, accept)
    if (!result.ok) {
      showToast({ tone: 'danger', message: result.error || 'Could not answer that request' })
      return
    }
    if (accept) setPalIds((ids) => [...new Set([...ids, request.fromUid])])
    showToast({ tone: 'success', message: accept ? 'Pal added' : 'Request declined' })
  }

  async function drop(uid) {
    const result = await removePal(user?.uid, uid)
    if (!result.ok) {
      showToast({ tone: 'danger', message: result.error || 'Could not remove that pal' })
      return
    }
    setPalIds((ids) => ids.filter((item) => item !== uid))
    showToast({ tone: 'success', message: 'Pal removed' })
  }

  return (
    <div className="sm-form">
      <h3>Requests</h3>
      {requests.length === 0 ? <p className="sm-local-note">No pal requests waiting.</p> : null}
      {requests.map((request) => {
        const person = personFor(request.fromUid)
        return (
          <div key={request.id} className="sm-pal-row">
            <span>{personTitle(person)}<em>{personHandle(person)}</em></span>
            <div className="sm-card-actions">
              <button type="button" className="sm-primary-btn" onClick={() => answer(request, true)}>Accept</button>
              <button type="button" className="sm-ghost-btn" onClick={() => answer(request, false)}>Decline</button>
            </div>
          </div>
        )
      })}
      <h3>Pals</h3>
      {palIds.length === 0 ? <p className="sm-local-note">No pals yet. Open a profile and ask there.</p> : null}
      {palIds.map((uid) => {
        const person = personFor(uid)
        return (
          <div key={uid} className="sm-pal-row">
            <span>{personTitle(person)}<em>{personHandle(person)}</em></span>
            <div className="sm-card-actions">
              <button
                type="button"
                className="sm-ghost-btn"
                onClick={() => window.dispatchEvent(new CustomEvent('supermap:open-messages', {
                  detail: { uid, displayName: person.displayName || '', emoji: person.emoji || '◈', handle: personHandle(person) },
                }))}
              >
                Message
              </button>
              <button type="button" className="sm-danger-btn" onClick={() => drop(uid)}>Remove</button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function VaultPasscodeForm() {
  const { user, setVaultLock } = useSuperMapAccount()
  const [digits, setDigits] = useState(user?.vaultLock?.digits || 4)
  const [current, setCurrent] = useState('')
  const [nextCode, setNextCode] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  function digitsOnly(value, length) {
    return String(value || '').replace(/\D/g, '').slice(0, length)
  }

  async function onSubmit(event) {
    event.preventDefault()
    if (!user?.uid) return
    setError('')
    setNote('')
    setBusy(true)
    try {
      if (user.vaultLock) {
        const ok = await vaultPasscodeMatches(current, user.vaultLock, user.uid)
        if (!ok) {
          setError('Current passcode is wrong')
          return
        }
      }
      if (!nextCode && !again) {
        const cleared = await setVaultLock(null)
        if (!cleared.ok) setError(cleared.error || 'Could not remove the passcode')
        else {
          setNote('Vault passcode removed')
          setCurrent('')
        }
        return
      }
      if (!passcodeDigitsOk(nextCode, digits) || nextCode !== again) {
        setError(nextCode !== again ? 'Passcodes do not match' : `Use exactly ${digits} digits`)
        return
      }
      const hash = await hashVaultPasscode(nextCode, user.uid)
      const savedLock = await setVaultLock({ digits: Number(digits), hash })
      if (!savedLock.ok) setError(savedLock.error || 'Could not save the passcode')
      else {
        setNote(`Vault passcode saved (${digits} digits)`)
        setCurrent('')
        setNextCode('')
        setAgain('')
      }
    } catch (err) {
      setError(err.message || 'Could not save the passcode')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="sm-form" onSubmit={onSubmit}>
      <h3>Vault passcode</h3>
      <p className="sm-local-note">Optional. A 4- or 6-digit code locks the vault on this account until you enter it again.</p>
      <label>
        Length
        <select value={digits} onChange={(event) => setDigits(Number(event.target.value))}>
          <option value={4}>4 digits</option>
          <option value={6}>6 digits</option>
        </select>
      </label>
      {user?.vaultLock ? (
        <label>
          Current passcode
          <input inputMode="numeric" autoComplete="off" value={current} maxLength={6} onChange={(event) => setCurrent(digitsOnly(event.target.value, 6))} />
        </label>
      ) : null}
      <label>
        New passcode
        <input inputMode="numeric" autoComplete="off" value={nextCode} maxLength={digits} onChange={(event) => setNextCode(digitsOnly(event.target.value, digits))} />
      </label>
      <label>
        Confirm passcode
        <input inputMode="numeric" autoComplete="off" value={again} maxLength={digits} onChange={(event) => setAgain(digitsOnly(event.target.value, digits))} />
      </label>
      {error ? <p className="sm-auth-error">{error}</p> : null}
      {note ? <p className="sm-local-note">{note}</p> : null}
      <div className="sm-card-actions">
        <button type="submit" className="sm-primary-btn" disabled={busy}>{user?.vaultLock ? 'Update passcode' : 'Set passcode'}</button>
        {user?.vaultLock ? (
          <button
            type="button"
            className="sm-danger-btn"
            disabled={busy}
            onClick={async () => {
              setError('')
              setNote('')
              if (!user.vaultLock) return
              setBusy(true)
              try {
                const ok = await vaultPasscodeMatches(current, user.vaultLock, user.uid)
                if (!ok) {
                  setError('Current passcode is wrong')
                  return
                }
                const cleared = await setVaultLock(null)
                if (!cleared.ok) setError(cleared.error || 'Could not remove the passcode')
                else {
                  setNote('Vault passcode removed')
                  setCurrent('')
                  setNextCode('')
                  setAgain('')
                }
              } catch (err) {
                setError(err.message || 'Could not remove the passcode')
              } finally {
                setBusy(false)
              }
            }}
          >
            Remove passcode
          </button>
        ) : null}
      </div>
    </form>
  )
}

const INFRA_LAYERS = [
  { key: 'openRailwayMap', label: 'Open Railway Map' },
  { key: 'powerGrid', label: 'Power Grid (Worldwide)', hint: 'Zoom to 14 or closer to load lines and substations.' },
  { key: 'commsInfrastructure', label: 'Comms Infrastructure' },
]

function InfrastructurePanel() {
  const [layers, setLayers] = useState({})
  useEffect(() => {
    function onLayers(event) {
      setLayers(event.detail || {})
    }
    window.addEventListener('supermap:layers', onLayers)
    window.dispatchEvent(new CustomEvent('supermap:layers-request'))
    return () => window.removeEventListener('supermap:layers', onLayers)
  }, [])

  function toggle(key, on) {
    setLayers((prev) => ({ ...prev, [key]: on }))
    window.dispatchEvent(new CustomEvent('supermap:layer-toggle', { detail: { key, on } }))
  }

  return (
    <section className="sm-vault">
      <h3>Map layers</h3>
      <p className="sm-local-note">Rail, power, and communications layers on the OSINT map.</p>
      {INFRA_LAYERS.map((layer) => (
        <label key={layer.key} className="sm-check">
          <input type="checkbox" checked={!!layers[layer.key]} onChange={(event) => toggle(layer.key, event.target.checked)} />
          <span>{layer.label}{layers[layer.key] && layer.hint ? ` — ${layer.hint}` : ''}</span>
        </label>
      ))}
    </section>
  )
}

function ReportsPanel() {
  const { showToast } = useSuperMapAccount()
  const [reports, setReports] = useState([])
  useEffect(() => subscribeReports(setReports), [])
  return (
    <section className="sm-vault">
      <p className="sm-local-note">Reports sent to you. Other accounts cannot read this list.</p>
      {reports.map((report) => (
        <article key={report.id} className="sm-card">
          <span className="sm-type-badge">{report.reason === 'score' ? `Score ${report.suggestedScore || '?'}/5` : report.reason}</span>
          <h3>{report.target?.title || 'Site'}</h3>
          <p className="sm-card-summary">{report.note || 'No note.'}</p>
          <p className="sm-card-summary">{report.reporterName} · {when(report.createdAtMs)}</p>
          {report.target?.url ? <a href={report.target.url} target="_blank" rel="noopener noreferrer">Open</a> : null}
          {report.status === 'reviewed' ? <p className="sm-card-summary">Reviewed</p> : (
            <button type="button" className="sm-ghost-btn" onClick={async () => {
              try {
                const result = await markReportReviewed(report.id)
                if (result?.ok === false) showToast({ tone: 'danger', message: result.error || 'Could not update that report.' })
              } catch (error) {
                showToast({ tone: 'danger', message: error.message || 'Could not update that report.' })
              }
            }}>Mark reviewed</button>
          )}
        </article>
      ))}
      {reports.length === 0 ? <p className="sm-local-note">No reports yet.</p> : null}
    </section>
  )
}
