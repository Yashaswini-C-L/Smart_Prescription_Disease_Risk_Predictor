import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Layout from './Layout';

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    user: { id: '673cf9010000000000000001', name: 'Fictional Patient', email: 'patient@example.com' },
    logout: jest.fn()
  })
}));

const renderWithRouter = (initialEntries = ['/']) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<div>Dashboard Body</div>} />
          <Route path="profile" element={<div>Profile Body</div>} />
          <Route path="timeline" element={<div>Timeline Body</div>} />
          <Route path="timeline/:id" element={<div>Record Detail Body</div>} />
          <Route path="interactions" element={<div>Interactions Body</div>} />
          <Route path="risk-assessment" element={<div>Risk Assessment Body</div>} />
          <Route path="roadmap" element={<div>Roadmap Body</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

describe('Layout Dynamic Navbar Page Titles', () => {
  test('updates Navbar title dynamically when navigating between Dashboard and Profile', () => {
    renderWithRouter(['/']);

    // Initial Dashboard route
    expect(screen.getByRole('heading', { level: 2, name: 'Patient Dashboard' })).toBeInTheDocument();

    // Navigate to Profile via Sidebar link
    const profileLinks = screen.getAllByRole('link', { name: /My Profile/i });
    fireEvent.click(profileLinks[0]);

    expect(screen.getByRole('heading', { level: 2, name: 'Patient Profile' })).toBeInTheDocument();
    expect(screen.getByText('Profile Body')).toBeInTheDocument();

    // Navigate back to Dashboard via Sidebar link
    const dashboardLinks = screen.getAllByRole('link', { name: /Dashboard/i });
    fireEvent.click(dashboardLinks[0]);

    expect(screen.getByRole('heading', { level: 2, name: 'Patient Dashboard' })).toBeInTheDocument();
  });

  test('displays appropriate route-aware titles for reserved teammate module routes', () => {
    const cases = [
      ['/timeline', 'Medical Timeline & Records'],
      ['/timeline/123', 'Medical Record Details'],
      ['/interactions', 'Drug-Drug Interaction Checker'],
      ['/risk-assessment', 'Disease Risk Assessment'],
      ['/roadmap', 'Health Monitoring Roadmap']
    ];

    for (const [path, expectedTitle] of cases) {
      const { unmount } = renderWithRouter([path]);
      expect(screen.getByRole('heading', { level: 2, name: expectedTitle })).toBeInTheDocument();
      unmount();
    }
  });
});
