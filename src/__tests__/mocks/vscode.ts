/**
 * Lightweight vscode mock for unit tests.
 * Only implements what AnchorTracker needs: Position, Range, Uri.
 */

export class Position {
  constructor(
    public readonly line: number,
    public readonly character: number,
  ) {}

  isEqual(other: Position): boolean {
    return this.line === other.line && this.character === other.character;
  }

  isBefore(other: Position): boolean {
    return this.line < other.line || (this.line === other.line && this.character < other.character);
  }

  isAfter(other: Position): boolean {
    return this.line > other.line || (this.line === other.line && this.character > other.character);
  }
}

export class Range {
  public readonly start: Position;
  public readonly end: Position;

  constructor(startLine: number, startCharacter: number, endLine: number, endCharacter: number);
  constructor(start: Position, end: Position);
  constructor(
    startOrLine: number | Position,
    startCharOrEnd: number | Position,
    endLine?: number,
    endCharacter?: number,
  ) {
    if (typeof startOrLine === 'number') {
      this.start = new Position(startOrLine, startCharOrEnd as number);
      this.end = new Position(endLine!, endCharacter!);
    } else {
      this.start = startOrLine;
      this.end = startCharOrEnd as Position;
    }
  }

  get isEmpty(): boolean {
    return this.start.isEqual(this.end);
  }
}

export class Uri {
  private constructor(private _str: string) {}

  static parse(value: string): Uri {
    return new Uri(value);
  }

  toString(): string {
    return this._str;
  }
}
