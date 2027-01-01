export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

type PathParamName<Pattern extends string> = Pattern extends `${string}:${infer Name}/${infer Rest}`
  ? Name | PathParamName<Rest>
  : Pattern extends `${string}:${infer Name}`
    ? Name
    : never

/** The values of a pattern's `:params`: `/projects/:projectId` takes a `projectId`. */
export type PathParams<Pattern extends string> = Record<PathParamName<Pattern>, string>

// A plain `ApiRoute` stands for any endpoint, so its parameters are not known.
type PathArguments<Pattern extends string> = string extends Pattern
  ? never[]
  : [PathParamName<Pattern>] extends [never]
    ? []
    : [params: PathParams<Pattern>]

export type ApiRoute<
  Method extends HttpMethod = HttpMethod,
  Pattern extends string = string,
> = Readonly<{
  method: Method
  /** The path with its `:params` in place, as Express reads it. */
  pattern: Pattern
  /**
   * The path of one request, without the prefix the project mounts its API on
   * or a query string. Each value is encoded here, so a caller passes it as it is.
   */
  path: (...args: PathArguments<Pattern>) => string
}>

/** One endpoint. The parameters of its path come from the pattern, so neither can miss one. */
export function defineRoute<const Method extends HttpMethod, const Pattern extends `/${string}`>(
  method: Method,
  pattern: Pattern,
): ApiRoute<Method, Pattern> {
  return {
    method,
    pattern,
    path: (...[params]) => {
      const values: Record<string, string> = params ?? {}
      return pattern.replace(/:(\w+)/g, (_match, name: string) =>
        encodeURIComponent(values[name] ?? ''),
      )
    },
  }
}
