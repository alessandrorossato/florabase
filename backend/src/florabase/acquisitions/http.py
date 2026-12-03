"""HTTP translation of acquisition errors for the acquisition and material routes."""

from types import TracebackType
from typing import Literal

from fastapi import HTTPException, status

from florabase.acquisitions.service import AcquisitionConflictError, AcquisitionNotFoundError


def http_error(error: AcquisitionConflictError | AcquisitionNotFoundError) -> HTTPException:
    code = (
        status.HTTP_404_NOT_FOUND
        if isinstance(error, AcquisitionNotFoundError)
        else status.HTTP_409_CONFLICT
    )
    return HTTPException(status_code=code, detail={"code": error.code, "message": error.message})


class acquisition_errors:  # noqa: N801 - used like a contextlib context manager
    """Translate acquisition errors; any other exception passes through untouched.

    A plain class, not ``@contextmanager``: contextlib re-assigns ``__traceback__`` on
    passing exceptions, which frozen-dataclass domain errors elsewhere refuse.
    """

    def __enter__(self) -> None:
        return None

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        traceback: TracebackType | None,
    ) -> Literal[False]:
        if isinstance(error, (AcquisitionConflictError, AcquisitionNotFoundError)):
            raise http_error(error) from error
        return False
