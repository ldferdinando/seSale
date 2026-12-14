"""subscriptions: cancelar pending_payment de planes de EVENTO

Revision ID: 639d88ca61d0
Revises: 4f8b2d6e91a3
Create Date: 2026-12-09 00:00:00.000000

Fix post-producción (ver a_revisar.md): desde la decisión 1 de la etapa
"publicación libre + moderación de flyers", los planes pagos de EVENTO
(dest/pro) ya no dan ningún beneficio — si alguien completara uno de estos
pagos pendientes, pagaría por nada. Esta migración cierra (cancela) las
Subscription de plan de evento (`event_id IS NOT NULL`) que habían quedado
en `pending_payment` (nadie llegó a pagar) antes de este fix.

No toca las `pending_approval` (avisos de transferencia esperando revisión
del admin) — esas se dejan para que el admin las revise a mano y gestione
una posible devolución si corresponde (decisión 2 del fix). Tampoco toca
nada de planes Banner (`event_id IS NULL`): sus pagos siguen funcionando
igual, fuera de alcance de este fix.

Es una migración de DATOS: el downgrade no puede reconstruir qué filas eran
`pending_payment` originalmente (mismo motivo que la migración 0042) — queda
como no-op documentado.
"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "639d88ca61d0"
down_revision: Union[str, None] = "4f8b2d6e91a3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # `status::text = 'pending_payment'` (no comparar contra el enum
    # directamente): 'pending_payment' se agregó al enum `subscriptionstatus`
    # con ADD VALUE en la migración 7c3e9f1a2b40 (0030), y Postgres no permite
    # usar un valor de enum agregado en la misma transacción en la que se
    # agregó — `alembic/env.py` corre toda la cadena en una única transacción,
    # así que una base nueva (CI) rompe acá. En producción no falla porque
    # 7c3e9f1a2b40 ya está commiteada. `'cancelled'` en el SET es un valor
    # original del enum (desde 0002), no hace falta castearlo.
    op.execute(
        "UPDATE subscriptions SET status = 'cancelled' "
        "WHERE status::text = 'pending_payment' AND event_id IS NOT NULL"
    )


def downgrade() -> None:
    # Irreversible (ver docstring): no se puede saber qué filas estaban en
    # pending_payment antes del upgrade sin el backup de producción.
    pass
