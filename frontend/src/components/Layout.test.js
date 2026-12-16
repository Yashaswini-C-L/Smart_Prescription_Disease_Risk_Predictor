import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Layout from './Layout';
import { usePatient } from '../services/PatientContext';

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    user: { id: '673cf9010000000000000001', name: 'Owner User', email: 'owner@example.com' },
    logout: jest.fn()
  })
}));

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

const renderWithRouter = (initialEntries = ['/']) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<div>Dashboard Body</div>} />
          <Route path="family" element={<div>Family Management Body</div>} />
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

describe('Layout Dynamic Navbar Page Titles & Global Active-Patient Indicators', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePatient.mockReturnValue({
      selectedPatient: {
        _id: '673cf9010000000000000011',
        name: 'Owner Self',
        relationship: 'self'
      },
      loading: false
    });
  });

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

    // Navigate to Family Management via Sidebar link
    const familyLinks = screen.getAllByRole('link', { name: /Family Management/i });
    fireEvent.click(familyLinks[0]);

    expect(screen.getByRole('heading', { level: 2, name: 'Family Management' })).toBeInTheDocument();
    expect(screen.getByText('Family Management Body')).toBeInTheDocument();
  });

  test('displays active patient identity cleanly in Navbar and Sidebar while keeping Account Owner separate and linking to /family', () => {
    usePatient.mockReturnValue({
      selectedPatient: {
        _id: '673cf9010000000000000022',
        name: 'Maya Sharma',
        relationship: 'daughter'
      },
      loading: false
    });

    renderWithRouter(['/']);

    // Navbar active patient indicator
    const navbarPatient = screen.getByTestId('navbar-active-patient');
    expect(navbarPatient).toHaveTextContent(/Viewing patient:\s*Maya Sharma/i);
    expect(navbarPatient).toHaveTextContent(/Daughter/i);
    expect(navbarPatient).toHaveAttribute('href', '/family');

    // Sidebar active patient indicators (mobile & desktop) keep Account Owner separate
    const sidebarPatients = screen.getAllByTestId('sidebar-active-patient');
    expect(sidebarPatients.length).toBeGreaterThanOrEqual(1);
    expect(sidebarPatients[0]).toHaveTextContent(/Viewing Patient/i);
    expect(sidebarPatients[0]).toHaveTextContent('Maya Sharma');
    expect(sidebarPatients[0]).toHaveTextContent('Daughter');

    // Account Owner identity remains distinct in Sidebar footer
    expect(screen.getAllByText('Owner User').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('owner@example.com').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Account Owner').length).toBeGreaterThanOrEqual(1);

    // Clicking Navbar active-patient link navigates quickly to Family Management
    fireEvent.click(navbarPatient);
    expect(screen.getByRole('heading', { level: 2, name: 'Family Management' })).toBeInTheDocument();
    expect(screen.getByText('Family Management Body')).toBeInTheDocument();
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
