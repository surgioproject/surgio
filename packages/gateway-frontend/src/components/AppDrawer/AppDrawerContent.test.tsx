import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SnackbarProvider } from 'notistack'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import client from '@/libs/http'
import { stores } from '@/stores'

import AppDrawerContent from './AppDrawerContent'

const renderDrawer = () =>
  render(
    <SnackbarProvider>
      <MemoryRouter initialEntries={['/artifacts']}>
        <Routes>
          <Route path="/artifacts" element={<AppDrawerContent />} />
          <Route path="/auth" element={<div>auth-page</div>} />
        </Routes>
      </MemoryRouter>
    </SnackbarProvider>
  )

describe('<AppDrawerContent /> logout', () => {
  beforeEach(() => {
    stores.config.updateConfig({
      backendVersion: '1.0.0',
      accessToken: 'admin-token',
      viewerToken: 'viewer-token',
      urlAccessToken: 'url-token',
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('clears stored tokens and navigates to /auth after logout succeeds', async () => {
    const postSpy = vi
      .spyOn(client, 'post')
      .mockResolvedValue({ data: { status: 'ok' } })
    const user = userEvent.setup()

    renderDrawer()
    await user.click(screen.getByRole('button', { name: '登出' }))

    await waitFor(() =>
      expect(screen.getByText('auth-page')).toBeInTheDocument()
    )
    expect(postSpy).toHaveBeenCalledWith('/api/auth/logout')
    expect(stores.config.config.accessToken).toBeNull()
    expect(stores.config.config.viewerToken).toBeNull()
    expect(stores.config.config.urlAccessToken).toBeNull()
    expect(stores.config.config.backendVersion).toBe('1.0.0')
  })

  test('keeps stored tokens when logout fails', async () => {
    vi.spyOn(client, 'post').mockRejectedValue(new Error('network error'))
    const user = userEvent.setup()

    renderDrawer()
    await user.click(screen.getByRole('button', { name: '登出' }))

    await waitFor(() =>
      expect(screen.getByText(/登出失败/)).toBeInTheDocument()
    )
    expect(stores.config.config.accessToken).toBe('admin-token')
    expect(stores.config.config.viewerToken).toBe('viewer-token')
    expect(stores.config.config.urlAccessToken).toBe('url-token')
  })
})
