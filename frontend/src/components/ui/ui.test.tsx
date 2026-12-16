import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Badge, EmptyState, Progress, Skeleton } from './index';
import { StatusBadge, FeatureNotice } from '../common';

describe('UI primitives', () => {
  it('renders badge variants and content', () => {
    render(<Badge variant="success">Ready</Badge>);
    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

  it('renders empty states with an action', () => {
    render(
      <EmptyState
        title="No meetings yet"
        description="Record a real conversation to populate your library."
        action={<button type="button">New meeting</button>}
      />,
    );
    expect(screen.getByText('No meetings yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New meeting' })).toBeInTheDocument();
  });

  it('clamps progress values in the DOM', () => {
    const { container } = render(<Progress value={140} />);
    const indicator = container.querySelector('[style*="width"]') as HTMLElement;
    expect(indicator.style.width).toBe('100%');
  });

  it('renders skeletons as decorative containers', () => {
    const { container } = render(<Skeleton className="h-4 w-10" />);
    expect(container.firstChild).toHaveClass('h-4');
  });
});

describe('shared status components', () => {
  it('renders status badges with readable labels', () => {
    render(<StatusBadge status="recording" />);
    expect(screen.getByText(/Recording/i)).toBeInTheDocument();
  });

  it('renders a feature notice with a title and description', () => {
    render(
      <FeatureNotice
        tone="warning"
        title="AI provider is not configured"
        description="Add a free Gemini API key to enable model-backed summaries."
      />,
    );
    expect(screen.getByText('AI provider is not configured')).toBeInTheDocument();
    expect(screen.getByText(/Gemini/)).toBeInTheDocument();
  });
});

describe('404 page', () => {
  it('links anonymous visitors home', async () => {
    const { NotFoundPage } = await import('@/pages/not-found');
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back home/i })).toHaveAttribute('href', '/');
  });
});
