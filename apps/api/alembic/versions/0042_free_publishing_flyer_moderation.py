"""events: flyer moderation + auto-approve pending events

Revision ID: 4f8b2d6e91a3
Revises: 2d5a8f3c1b67
Create Date: 2026-11-21 12:00:00.000000

Fase 2 de "publicación libre + moderación de flyers" (ver a_revisar.md):

- Los eventos ya no pasan por aprobación previa: `create_event` ahora los
  crea directamente en `approved`. Esta migración además aprueba
  automáticamente los eventos `pending` que ya existían (decisión 2 del
  plan). Los `rejected` quedan igual — no se tocan.
- El flyer deja de depender del plan: cualquier evento puede subir uno,
  pero el que sube el organizador dueño necesita aprobación del admin.
  `flyer_url` pasa a significar siempre "el flyer aprobado y público";
  `flyer_pending_url` es el candidato esperando revisión y
  `flyer_rejection_reason` el motivo opcional de un rechazo. Los flyers ya
  aprobados (`flyer_url` no nulo) quedan marcados `flyer_status=approved`
  sin re-moderar (decisión 3).
- `site_settings.last_flyer_admin_notification_at`: para el aviso
  agrupado al admin de flyers pendientes (sin cron, se calcula de forma
  lazy comparando contra este valor).

El backfill `status: pending -> approved` es una migración de DATOS, no
solo de esquema — el downgrade no puede reconstruir qué filas eran
`pending` originalmente sin el backup de producción (ver riesgos en
a_revisar.md). El downgrade de columnas/enum sí es limpio y reversible.
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "4f8b2d6e91a3"
down_revision: Union[str, None] = "2d5a8f3c1b67"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FLYER_STATUS_ENUM = sa.Enum("pending", "approved", "rejected", name="flyerstatus")


def upgrade() -> None:
    bind = op.get_bind()
    FLYER_STATUS_ENUM.create(bind, checkfirst=True)

    with op.batch_alter_table("events", schema=None) as batch_op:
        batch_op.add_column(sa.Column("flyer_status", FLYER_STATUS_ENUM, nullable=True))
        batch_op.add_column(sa.Column("flyer_pending_url", sa.String(), nullable=True))
        batch_op.add_column(sa.Column("flyer_rejection_reason", sa.String(length=500), nullable=True))

    with op.batch_alter_table("site_settings", schema=None) as batch_op:
        batch_op.add_column(sa.Column("last_flyer_admin_notification_at", sa.DateTime(), nullable=True))

    # Backfill — decisión 3: flyers ya aprobados quedan aprobados sin re-moderar.
    op.execute("UPDATE events SET flyer_status = 'approved' WHERE flyer_url IS NOT NULL")
    # Backfill — decisión 2: eventos pending al deploy se aprueban automáticamente.
    op.execute("UPDATE events SET status = 'approved' WHERE status = 'pending'")


def downgrade() -> None:
    with op.batch_alter_table("site_settings", schema=None) as batch_op:
        batch_op.drop_column("last_flyer_admin_notification_at")

    with op.batch_alter_table("events", schema=None) as batch_op:
        batch_op.drop_column("flyer_rejection_reason")
        batch_op.drop_column("flyer_pending_url")
        batch_op.drop_column("flyer_status")

    bind = op.get_bind()
    FLYER_STATUS_ENUM.drop(bind, checkfirst=True)
