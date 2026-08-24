import ApiError from "../utils/ApiError.js";

export const validate = (schema) => (req, res, next) => {
  try {
    const result = schema.safeParse({
      body: req.body,
      query: req.query,
      params: req.params,
    });

    if (!result.success) {
      const errorMessages = result.error.errors.map((err) => ({
        field: err.path.slice(1).join("."), // removes 'body' or 'query' prefix
        message: err.message,
      }));
      throw new ApiError(400, "Validation failed", errorMessages);
    }

    // Replace request elements with parsed, cleaned and typed values
    if (result.data.body !== undefined) req.body = result.data.body;
    if (result.data.query !== undefined) req.query = result.data.query;
    if (result.data.params !== undefined) req.params = result.data.params;

    next();
  } catch (error) {
    next(error);
  }
};
export default validate;
