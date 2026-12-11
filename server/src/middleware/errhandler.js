export const error_handler = (err, req, res, next) => {
  // Delegate if the response has already started
  if (res.headersSent) {
    return next(err);
  }

  // Default error status
  let status = 500;

  const errorStatus = err.status ?? err.statusCode;

  // Check whether the error contains a valid HTTP status
  if (
    Number.isInteger(errorStatus) &&
    errorStatus >= 400 &&
    errorStatus <= 599
  ) {
    status = errorStatus;
  }

  // Handle server-side errors
  if (status >= 500) {
    console.error({
      name: err.name,
      code: err.code,
      status,
      method: req.method,
    });

    return res.status(status).json({
      error: "Internal server error",
    });
  }

  // Handle client-side errors
  return res.status(status).json({
    error: "Invalid request",
  });
};
