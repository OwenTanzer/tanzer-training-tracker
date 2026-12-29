// Owner-side adapter exposes preview data, approve, history and revoke only.
// Render untrusted labels as text. No agent tokens or OAuth callbacks in the DOM.
export async function showConsent(root, preview, actions) {
  root.replaceChildren()
  const add = (parent, tag, text) => {
    const element = document.createElement(tag)
    element.textContent = text
    parent.append(element)
    return element
  }
  const date = seconds => new Date(seconds * 1000).toLocaleString()
  const status = add(root, 'p', '')
  status.setAttribute('role', 'status')
  const box = add(root, 'section', '')
  const history = add(root, 'section', '')
  const button = (parent, label, action) => {
    const control = add(parent, 'button', label)
    control.type = 'button'
    control.style.minHeight = '44px'
    control.onclick = async () => {
      control.disabled = true
      try { await action() } catch {
        status.textContent = 'Unable to confirm access. Refresh access history before trying again.'
      } finally { control.disabled = false }
    }
  }
  async function refresh() {
    const rows = await actions.history()
    history.replaceChildren()
    add(history, 'h3', 'Access history')
    for (const row of rows) {
      const entry = add(history, 'article', '')
      const state = row.revoked ? 'Revoked' : row.active ? 'Active' : 'Inactive or awaiting connection'
      add(entry, 'p', [row.client, actions.dogLabel(row.dog), state,
        row.first_day + ' to ' + row.last_day, JSON.parse(row.fields).join(', '),
        'Approved ' + date(row.approved), 'Expires ' + date(row.expires)].join(' · '))
      const reads = JSON.parse(row.reads)
      const details = add(entry, 'details', '')
      add(details, 'summary', reads.length + (reads.length === 1 ? ' read' : ' reads'))
      for (const time of reads) add(details, 'p', date(time))
      if (!row.revoked && row.expires * 1000 > Date.now()) {
        button(entry, 'Revoke access', async () => {
          await actions.revoke(row.id)
          status.textContent = 'Access revoked.'
          await refresh()
        })
      }
    }
  }
  root.style.overflowWrap = 'anywhere'
  if (preview) {
    const { client, resource, callback, dog, from, through, fields, id } = preview
    add(box, 'h2', 'Allow ' + client + ' to read shared training sessions?')
    add(box, 'p', [actions.dogLabel(dog), from + ' to ' + through, fields.join(', '), resource, callback].join(' · '))
    add(box, 'p', 'Up to 100 reads in 15 minutes. Signing out or saving changes ends access. Copies already read cannot be recalled.')
    button(box, 'Allow read access', async () => {
      await actions.approve(id, 'allow')
      box.replaceChildren()
      status.textContent = 'Approved. Check access history for connection status.'
      await refresh()
    })
    button(box, 'Cancel', () => box.replaceChildren())
  }
  button(root, 'Refresh access history', refresh)
  await refresh()
}
