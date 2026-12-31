import { Link } from '@tanstack/react-router';
import { PageTitle } from './PageTitle';

export function NotFound() {
  return (
    <div className="max-w-160">
      <PageTitle>Não encontrado</PageTitle>
      <p className="mt-4">Confira o endereço ou volte ao início.</p>
      <p className="mt-4">
        <Link to="/" className="text-link underline">
          Ir para o início
        </Link>
      </p>
    </div>
  );
}
