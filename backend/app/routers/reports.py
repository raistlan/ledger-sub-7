from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models import Entry, User
from app.modules.reports import InvalidReportRange, build_summary, validate_range

router = APIRouter(prefix="/api/v1/reports", tags=["reports"])


@router.get("/summary")
async def get_summary(
    start: date,
    end: date,
    group_by: Literal["week", "month"] | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        validate_range(start, end)
    except InvalidReportRange as e:
        raise HTTPException(status_code=400, detail=str(e))

    result = await db.execute(
        select(Entry)
        .where(
            Entry.user_id == current_user.id,
            Entry.date >= start,
            Entry.date <= end,
        )
        .order_by(Entry.date.asc(), Entry.created_at.asc())
    )
    entries = result.scalars().all()

    return {
        "data": build_summary(entries, start, end, group_by, current_user.week_start_day)
    }
