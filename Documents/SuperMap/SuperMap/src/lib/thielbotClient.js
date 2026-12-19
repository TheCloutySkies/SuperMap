/**
 * The visitor's own records for ThielBot, trimmed to a plain snapshot.
 *
 * The server already reads every public feed; this adds the account's own
 * profile, vault, pals and cases, plus the public bulletin threads. Nothing
 * private of another person is read, and nothing here is stored on the server.
 */
import { useEffect, useMemo, useState } from 'react'
import { localCases } from '../features/batman/caseStore'
import { palsOf, subscribePals } from '../features/accounts/pals'
import { subscribeLatestThreads } from '../features/accounts/socialData'

export function useThielBotClient(account) {
  const user = account?.user
  const vault = account?.vault
  const [threads, setThreads] = useState([])
  const [palProfiles, setPalProfiles] = useState([])

  const palIds = useMemo(() => (user ? palsOf(user) : []), [user])
  const palKey = palIds.join(',')

  useEffect(() => {
    if (!user?.uid) {
      const timer = setTimeout(() => setThreads([]), 0)
      return () => clearTimeout(timer)
    }
    return subscribeLatestThreads((rows) => {
      setThreads(Array.isArray(rows) ? rows.slice(0, 10) : [])
    })
  }, [user?.uid])

  useEffect(() => {
    if (!palKey) {
      const timer = setTimeout(() => setPalProfiles([]), 0)
      return () => clearTimeout(timer)
    }
    return subscribePals(palKey.split(','), (rows) => {
      setPalProfiles(Array.isArray(rows) ? rows : [])
    })
  }, [palKey])

  return useMemo(() => {
    const bulletin = threads.map((row) => ({
      title: String(row?.title || ''),
      authorName: String(row?.authorName || row?.author || ''),
      board: String(row?.boardName || row?.board || ''),
      body: String(row?.body || row?.excerpt || '').slice(0, 300),
      createdAtMs: Number(row?.createdAtMs || 0),
    })).filter((row) => row.title)

    const profiles = palProfiles.map((row) => ({
      uid: String(row?.uid || ''),
      displayName: String(row?.displayName || ''),
      handle: String(row?.handle || ''),
      presence: String(row?.presence || ''),
      bio: String(row?.bio || '').slice(0, 180),
      bulletinTagline: String(row?.bulletinTagline || ''),
    })).filter((row) => row.uid)

    if (!user) return { bulletin, profiles }

    const items = Array.isArray(vault) ? vault : []
    const saved = items
      .filter((row) => row?.type !== 'place' && row?.payload?.kind !== 'vault-folder')
      .slice(0, 40)
      .map((row) => ({ title: String(row?.title || ''), summary: String(row?.summary || '').slice(0, 160) }))
      .filter((row) => row.title)
    const places = items
      .filter((row) => row?.type === 'place')
      .slice(0, 40)
      .map((row) => ({ title: String(row?.title || ''), kind: 'place', listName: String(row?.payload?.listName || 'General') }))
      .filter((row) => row.title)

    let cases = []
    try {
      cases = localCases(user.uid).slice(0, 8).map((row) => ({
        title: String(row?.title || row?.name || 'Untitled case'),
        nodes: Array.isArray(row?.nodes) ? row.nodes.length : Array.isArray(row?.items) ? row.items.length : 0,
      }))
    } catch {
      cases = []
    }

    return {
      account: {
        displayName: String(user.displayName || ''),
        handle: String(user.handle || ''),
        presence: String(user.presence || ''),
        bio: String(user.bio || '').slice(0, 220),
        bulletinTagline: String(user.bulletinTagline || ''),
        visibility: user.visibility === 'private' ? 'private' : 'public',
        pals: palProfiles.map((row) => String(row?.displayName || '')).filter(Boolean).slice(0, 12),
        vault: [...places, ...saved].slice(0, 30),
        saved,
        cases,
      },
      bulletin,
      profiles,
    }
  }, [user, vault, threads, palProfiles])
}
