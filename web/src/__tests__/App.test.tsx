import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('App', () => {
  it('renders the PIIWash local-first shell', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'PIIWash' })).toBeInTheDocument();
    expect(screen.getByText(/100% Local/i)).toBeInTheDocument();
  });
});
