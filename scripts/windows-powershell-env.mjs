/**
 * Import before starting `powershell.exe`, directly or through a child process.
 *
 * PowerShell 7 puts its own modules first in `PSModulePath`. Windows PowerShell
 * 5.1 inherits that and then loads modules built for a newer .NET, for example
 * an `Expand-Archive` that cannot run there. Without the variable it uses its
 * own default. Other platforms do not read it.
 */
delete process.env.PSModulePath;
