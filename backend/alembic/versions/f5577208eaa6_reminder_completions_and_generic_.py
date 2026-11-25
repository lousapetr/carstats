"""reminder completions and generic attachments

Revision ID: f5577208eaa6
Revises: a3f1c8e27b90
Create Date: 2026-11-25 12:08:40.572214

"""

import shutil
from pathlib import Path
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import sqlmodel

from app.core.config import settings


# revision identifiers, used by Alembic.
revision: str = "f5577208eaa6"
down_revision: Union[str, Sequence[str], None] = "a3f1c8e27b90"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Batch mode needs named foreign keys to add or drop them.
NAMING_CONVENTION = {"fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s"}
FK_REMINDER = "fk_attachment_reminder_id_reminder"
FK_COMPLETION = "fk_attachment_reminder_completion_id_remindercompletion"
CHECK_NAME = "ck_attachment_one_owner"
CHECK_SQL = (
    "(service_entry_id IS NOT NULL) + (reminder_id IS NOT NULL)"
    " + (reminder_completion_id IS NOT NULL) = 1"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "remindercompletion",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("reminder_id", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("mileage_km", sa.Float(), nullable=True),
        sa.Column("note", sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column("service_entry_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["reminder_id"], ["reminder.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["service_entry_id"], ["serviceentry.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("remindercompletion", schema=None) as batch_op:
        batch_op.create_index(
            batch_op.f("ix_remindercompletion_reminder_id"), ["reminder_id"], unique=False
        )
        batch_op.create_index(
            batch_op.f("ix_remindercompletion_service_entry_id"),
            ["service_entry_id"],
            unique=False,
        )

    with op.batch_alter_table(
        "attachment", recreate="always", naming_convention=NAMING_CONVENTION
    ) as batch_op:
        batch_op.add_column(sa.Column("reminder_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("reminder_completion_id", sa.Integer(), nullable=True))
        batch_op.alter_column("service_entry_id", existing_type=sa.INTEGER(), nullable=True)
        batch_op.create_index(
            batch_op.f("ix_attachment_reminder_completion_id"),
            ["reminder_completion_id"],
            unique=False,
        )
        batch_op.create_index(batch_op.f("ix_attachment_reminder_id"), ["reminder_id"], unique=False)
        batch_op.create_foreign_key(
            FK_REMINDER, "reminder", ["reminder_id"], ["id"], ondelete="CASCADE"
        )
        batch_op.create_foreign_key(
            FK_COMPLETION,
            "remindercompletion",
            ["reminder_completion_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch_op.create_check_constraint(CHECK_NAME, CHECK_SQL)

    # Reminders completed before history existed get one completion each, dated by completed_at.
    op.execute(
        "INSERT INTO remindercompletion (reminder_id, date, mileage_km, note, created_at)"
        " SELECT id, date(completed_at), NULL, NULL, completed_at FROM reminder"
        " WHERE completed_at IS NOT NULL"
    )


def downgrade() -> None:
    """Downgrade schema; reminder and completion attachments are deleted with their files."""
    conn = op.get_bind()
    reminder_ids = [
        row[0]
        for row in conn.execute(
            sa.text("SELECT DISTINCT reminder_id FROM attachment WHERE reminder_id IS NOT NULL")
        )
    ]
    completion_ids = [row[0] for row in conn.execute(sa.text("SELECT id FROM remindercompletion"))]
    op.execute(
        "DELETE FROM attachment WHERE reminder_id IS NOT NULL"
        " OR reminder_completion_id IS NOT NULL"
    )

    with op.batch_alter_table(
        "attachment", recreate="always", naming_convention=NAMING_CONVENTION
    ) as batch_op:
        batch_op.drop_constraint(CHECK_NAME, type_="check")
        batch_op.drop_constraint(FK_COMPLETION, type_="foreignkey")
        batch_op.drop_constraint(FK_REMINDER, type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_attachment_reminder_id"))
        batch_op.drop_index(batch_op.f("ix_attachment_reminder_completion_id"))
        batch_op.alter_column("service_entry_id", existing_type=sa.INTEGER(), nullable=False)
        batch_op.drop_column("reminder_completion_id")
        batch_op.drop_column("reminder_id")

    with op.batch_alter_table("remindercompletion", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_remindercompletion_service_entry_id"))
        batch_op.drop_index(batch_op.f("ix_remindercompletion_reminder_id"))
    op.drop_table("remindercompletion")

    # Files go last, once every schema change above has succeeded.
    uploads = Path(settings.uploads_dir)
    for reminder_id in reminder_ids:
        shutil.rmtree(uploads / "reminders" / str(reminder_id), ignore_errors=True)
    for completion_id in completion_ids:
        shutil.rmtree(uploads / "completions" / str(completion_id), ignore_errors=True)
